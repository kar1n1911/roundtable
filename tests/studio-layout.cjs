// Run from the repository root with Node 22.13+, Playwright and Chrome.
const {chromium}=require('playwright')
const {stripTypeScriptTypes}=require('node:module')
const {readFileSync,existsSync}=require('node:fs')
const {dirname,join}=require('node:path')
const assert=require('node:assert/strict')

// Orca bundles the studio and its relative imports into the editor frame. Do the same here:
// each module becomes a function returning its exports, in dependency order.
function bundle(entry){
 const code=[],seen=new Set()
 const source=f=>{const text=readFileSync(f,'utf8');return /\.tsx?$/.test(f)?stripTypeScriptTypes(text):text}
 const resolve=(from,spec)=>{const f=join(dirname(from),spec);return existsSync(f)?f:f+'.ts'}
 const imports=(f,text)=>text.replace(/^import (\w+) from '(\.[^']+)'$/gm,(_,name,spec)=>'const '+name+'=__m['+JSON.stringify(visit(resolve(f,spec)))+'].default')
   .replace(/^import \{([^}]+)\} from '(\.[^']+)'$/gm,(_,names,spec)=>'const {'+names.replace(/\s+as\s+/g,':')+'}=__m['+JSON.stringify(visit(resolve(f,spec)))+']')
 function visit(f){
   if(seen.has(f))return f
   seen.add(f)
   let text=imports(f,source(f))
   const names=[...text.matchAll(/^export (?:async )?(?:const|let|function|class) (\w+)/gm)].map(m=>m[1])
   text=text.replace(/^export default /gm,'__e.default=').replace(/^export /gm,'')
   code.push('__m['+JSON.stringify(f)+']=(()=>{const __e={};\n'+text+'\nreturn Object.assign(__e,{'+names.join(',')+'})})()')
   return f
 }
 const main=imports(entry,source(entry))
 return 'const __m={};\n'+code.join('\n')+'\n'+main
}

async function check(){
 const browser=await chromium.launch({channel:'chrome'})
 try{
   const page=await browser.newPage()
   // A busy machine can raise this with TIMEOUT=<ms>.
   page.setDefaultTimeout(Number(process.env.TIMEOUT)||4000)
   await page.setContent('<!doctype html><html><body></body></html>')
   await page.evaluate(()=>{
     let online=false,permission='read'
     const peers=Array.from({length:7},(_,i)=>({who:'成员'+i,model:'demo',state:'空闲'}))
     const study={round:'demo',question:'长报告',phase:'done',revealed:['summary']}
     const project={name:'demo',path:'/tmp/demo'}
     const tasks=[
       {id:1,title:'待领取的任务',state:'open',owner:null,result:null},
       {id:2,title:'我在做的任务',state:'working',owner:'用户',result:null},
       {id:3,title:'等我复核的任务',state:'review',owner:'成员1',result:'已完成，测试通过'}
     ]
     let edits=[{id:'e1',who:'成员2',path:'src/a.txt',before:'旧内容\n'.repeat(40),after:'新内容'}]
     const spec={repo:'/tmp/demo',base:'abc1234567890',command:['node','--test'],people:[{who:'成员0',runtime:'claude',model:'opus',role:'architect',effort:'auto'},{who:'成员1',runtime:'codex',model:'',role:'engineer',effort:'auto'}],plan:{goal:'实现登录',constraints:'',coordinator:'',tasks:[{id:'T1',title:'写接口',owner:'成员1',inputs:[],files:['src/a.js'],deps:[],acceptance:'测试通过'},{id:'T2',title:'补校验',owner:'成员1',inputs:['src/a.js'],files:['src/b.js'],deps:['T1'],acceptance:'门禁通过'}]}}
     const feedback=Array.from({length:18},(_,i)=>'门禁失败第 '+(i+1)+' 行：expected 200 got 500').join('\n')
     window.plan={version:1,status:'draft',hash:'h1',spec}
     window.calls=[]
     const store={}
     window.stored=store
     let auth={authorized:true,pending:false,notice:''}
     window.orca={document:{get:async()=>({})},storage:{get:async k=>store[k]??null,set:async(k,v)=>{store[k]=v},onDidChange:()=>({dispose(){}})},plugin:{on:()=>{},request:async(name,input)=>{
       if(name==='goal-route'){
         window.routes.push(input)
         return {route:window.route}
       }
       if(name==='oauth')return auth
       if(name==='project'){
         (window.projects=window.projects||[]).push(input)
         if(input.mode==='list')return {current:'/tmp/demo',paths:['/tmp/old','/tmp/demo']}
         if(input.mode==='browse')return {path:'/tmp/picked'}
         return {room:'test'}
       }
       if(name==='studio-focus')return {}
       if(name==='models')return {ids:['gpt-x','gpt-y'],source:'ChatGPT 账号可见模型'}
       if(name==='studio-list')return {current:'test',rooms:[{room:'test',project}]}
       if(name==='workflows')return {items:[{id:'w1',builtin:true,name:'设计评审',brief:'评审方案',requirement:'请提供方案说明',minFiles:0,mode:'auto',output:'结论',participants:[],budget:64,recover:true}]}
       if(name==='material')return input.last?{file:{name:input.name,text:'材料正文',clipped:false}}:{}
       if(name==='report')return {documents:[{label:'A',who:'成员0',body:'正文\n'.repeat(200)}]}
       if(name==='room'&&(input.action||input.op!=='read'))window.calls.push(input)
       if(input.action==='service-start')online=true
       if(input.action==='permission'){permission=input.permission;edits=[]}
       if(input.action==='apply-edit')edits=edits.filter(e=>e.id!==input.editId)
       if(window.memberFailure){
         Object.assign(peers[0],{health:'failed',reason:'登录失效',excluded:false,paused:true})
         window.memberFailure=false
       }
       if(input.action==='start')peers.push({who:input.member,role:input.role,runtime:'oauth',provider:input.provider,model:input.model,effort:input.effort,state:'空闲',paused:false,credit:2})
       if(input.action==='pause'||input.action==='resume'){const p=peers.find(p=>p.who===input.member);p.excluded=input.action==='pause';p.health='ok';delete p.reason;p.paused=p.excluded}
       if(input.action==='detach')peers.splice(peers.findIndex(p=>p.who===input.member),1)
       if(input.action==='service-stop')online=false
       if(window.clearTeam){window.team=peers.splice(0);window.clearTeam=false}
       if(input.action==='team-auto')peers.push(...window.team)
       if(input.action==='plan-approve')window.plan={...window.plan,status:'running',tasks:[{...spec.plan.tasks[0],state:'approved',worker:'成员0',feedback:'首轮审查意见\n已通过不显示'},{...spec.plan.tasks[1],state:'working',worker:'成员1',feedback:'首轮门禁未通过\n第二轮修复中'}]}
       if(input.action==='plan-stop')window.plan={...window.plan,status:'cancelled',quota:undefined,tasks:[{...spec.plan.tasks[0],state:'integrated',worker:'成员0',commit:'abc123456789',feedback:'首轮门禁失败\n已集成不显示'},{...spec.plan.tasks[1],state:'blocked',worker:'成员1',error:'agy 超时',feedback}]}
       if(input.action==='plan-merge')window.plan={...window.plan,branch:{...window.plan.branch,state:'merged',target:undefined}}
       if(input.action==='plan-decide')window.plan={...window.plan,status:'running'}
       if(input.action==='plan-draft'||input.action==='plan-generate')window.plan={version:window.plan.version+1,status:'draft',hash:'h2',spec}
       if(window.routes&&input.action==='research')study.question=input.body
       if(window.routes&&input.action==='plan-generate'){
         window.plan.spec={...spec,plan:{...spec.plan,goal:input.goal},
           gates:[{name:'单测',cmd:['node','--test'],required:true,timeout:600000}],
           repairs:[{round:1,errors:[{code:'overlap',task:'T2',detail:'补依赖'}],action:'自检通过'}]}
       }
       return {room:'test',project:window.noProject?null:project,permission,edits,projectRead:true,peers,study,online,tasks,events:window.talk||[],cursor:window.talk?.length??0,plan:window.plan}
     }}}
   })
   await page.addScriptTag({content:bundle('src/orca/studio.ts')})
   await page.locator('article').waitFor()
   for(const online of [false,true]){
     if(online){
       await page.getByText('启动后台',{exact:true}).click()
       await page.locator('#state').filter({hasText:'在线'}).waitFor()
     }
     for(const [width,height] of [[1280,800],[860,540],[621,500],[540,680],[375,620],[320,568]]){
       await page.setViewportSize({width,height})
       for(const notice of ['', '提示文本']){
         const metrics=await page.evaluate(notice=>{
           const q=s=>document.querySelector(s)
           q('#notice').textContent=notice
           const sc=q('.scroll'),state=q('#state'),start=q('#start')
           sc.scrollTop=sc.scrollHeight
           window.scrollTo(0,10000)
           const root=document.documentElement
           return {
             overflow:root.scrollHeight-innerHeight||root.scrollWidth-innerWidth||scrollY,
             rail:q('aside').getBoundingClientRect().bottom,
             footer:q('footer').getBoundingClientRect().bottom,
             scroll:sc.scrollTop,
             gap:start.hidden?null:start.getBoundingClientRect().left-state.getBoundingClientRect().right
           }
         },notice)
         assert.equal(metrics.overflow,0)
         if(width>620)assert.equal(metrics.rail,height)
         assert.ok(metrics.footer<=height+1&&metrics.scroll>1000)
         assert.ok(online?metrics.gap===null:metrics.gap>=6)
       }
     }
   }
    // At 620px and below the composer folds to one line; focus, a draft or materials open it.
    await page.setViewportSize({width:375,height:620})
    await page.evaluate(()=>{document.querySelector('#notice').textContent='';document.activeElement?.blur?.()})
    await page.waitForFunction(()=>!document.querySelector('footer').classList.contains('open'))
    assert.equal(await page.locator('#options').isVisible(),false)
    assert.ok(await page.evaluate(()=>document.querySelector('.scroll').clientHeight>=innerHeight*0.5))
    await page.locator('textarea').focus()
    await page.locator('#options').waitFor({state:'visible'})
    assert.ok(await page.evaluate(()=>document.querySelector('footer').getBoundingClientRect().height<=innerHeight*0.55+1))
    assert.ok(await page.evaluate(()=>document.querySelector('.scroll').clientHeight>0))
    await page.locator('textarea').fill('一份草稿')
    await page.evaluate(()=>document.querySelector('textarea').blur())
    await page.waitForTimeout(100)
    assert.equal(await page.locator('#options').isVisible(),true)
    await page.locator('textarea').fill('')
    await page.evaluate(()=>document.querySelector('textarea').blur())
    await page.locator('#options').waitFor({state:'hidden'})
    await page.locator('#files').setInputFiles({name:'note.txt',mimeType:'text/plain',buffer:Buffer.from('材料正文')})
    await page.locator('#materials summary').filter({hasText:'note.txt'}).waitFor()
    await page.evaluate(()=>document.activeElement?.blur?.())
    await page.waitForTimeout(100)
    assert.equal(await page.evaluate(()=>document.querySelector('footer').classList.contains('open')),true)
    assert.equal(await page.locator('#options').isVisible(),true)
    await page.locator('#materials').getByRole('button',{name:'移除',exact:true}).click()
    await page.locator('#options').waitFor({state:'hidden'})
    assert.equal(await page.evaluate(()=>document.querySelector('footer').classList.contains('open')),false)
    await page.locator('textarea').focus()
    // Settings stay folded until asked for, and the button says what was changed.
    assert.equal(await page.locator('#budget').isVisible(),false)
    await page.locator('#options').click()
    await page.locator('#flow').waitFor({state:'visible'})
    assert.equal(await page.locator('#budget').isVisible(),true)
    await page.selectOption('#flow','w1')
    await page.evaluate(()=>document.activeElement?.blur?.())
    await page.waitForTimeout(100)
    assert.equal(await page.evaluate(()=>document.querySelector('footer').classList.contains('open')),true)
    assert.equal(await page.locator('#wf-description').isVisible(),true)
    assert.equal(await page.locator('#options').isVisible(),true)
    assert.equal(await page.locator('#options').textContent(),'设置 · 设计评审 · 64 KiB')
    await page.selectOption('#flow','')
    assert.equal(await page.locator('#options').textContent(),'设置')
    await page.locator('textarea').focus()
    await page.locator('#options').click()
    await page.locator('#flow').waitFor({state:'hidden'})
    await page.evaluate(()=>document.activeElement?.blur?.())
    await page.locator('#options').waitFor({state:'hidden'})
    await page.setViewportSize({width:320,height:568})
    await page.waitForFunction(()=>!document.querySelector('footer').classList.contains('open'))
    const compact=await page.evaluate(()=>({
      width:document.querySelector('textarea').getBoundingClientRect().width,
      overflow:document.documentElement.scrollWidth-innerWidth
    }))
    assert.ok(compact.width>=100)
    assert.equal(compact.overflow,0)
   // Approvals and task actions live on the main page, not only in the sidebar.
   await page.setViewportSize({width:1280,height:800})
   const last=()=>page.evaluate(()=>window.calls.at(-1))
    // Default read-only state and the header text "page · project".
    assert.ok(await page.evaluate(()=>document.querySelector('#access').classList.contains('perm-read')))
    const heading=await page.evaluate(()=>document.querySelector('h1').textContent)
    assert.ok(heading.includes('想法')&&heading.includes(' · '))
   const shot=async name=>{if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/'+name+'.png'})}
   await page.getByRole('button',{name:'1 项编辑待审批 ↓'}).click()
   assert.equal(await page.evaluate(()=>document.querySelector('.scroll').scrollTop),0)
   await shot('edits')
   await page.setViewportSize({width:375,height:620})
   await page.getByRole('button',{name:'1 项编辑待审批 ↓'}).waitFor()
   await shot('edits-375')
   await page.setViewportSize({width:1280,height:800})
   await page.getByText('应用编辑',{exact:true}).click()
   assert.deepEqual(await last(),{room:'test',action:'apply-edit',member:'',op:'read',body:'',editId:'e1'})
   await page.locator('.edit').waitFor({state:'detached'})
   // Discussion reads downwards, opens at the newest message and renders replies as text-only Markdown.
   await page.evaluate(()=>{window.talk=Array.from({length:30},(_,i)=>({seq:i+1,who:i%2?'成员1':'用户',op:'say',at:'2026-01-01 00:00:00',body:'第'+(i+1)+'条 `代码` <b>原样</b>'}))})
   await page.locator('nav button',{hasText:'讨论'}).click()
   await page.locator('#refresh').click()
   await page.getByText('第30条').waitFor()
   await page.evaluate(()=>{window.talk.push({seq:30.5,who:'成员1',op:'summary',at:'2026-01-01 00:00:00',body:'B · ## 推荐方案'})})
   await page.locator('#refresh').click()
   await page.getByRole('heading',{name:'推荐方案',exact:true}).waitFor()
   await page.evaluate(()=>{window.talk.pop()})
   await page.locator('#refresh').click()
   await page.getByRole('heading',{name:'推荐方案',exact:true}).waitFor({state:'detached'})
   const talk=page.locator('.talk'),scroll=()=>page.evaluate(()=>{const s=document.querySelector('.scroll');return s.scrollHeight-s.clientHeight-s.scrollTop})
   assert.match(await talk.first().textContent(),/第1条 `代码`/)
   assert.equal(await talk.last().locator('code').textContent(),'代码')
   assert.equal(await talk.locator('b').count(),0)
   assert.ok(await scroll()<2)
   await page.evaluate(()=>{document.querySelector('.scroll').scrollTop=100;window.talk=[...window.talk,{...window.talk[1],seq:31,body:'第31条'}]})
   await page.locator('#refresh').click()
   await page.getByText('第31条').waitFor({state:'attached'})
   assert.ok(await scroll()>100)
   await page.evaluate(()=>{window.talk=undefined})
   await page.locator('nav button',{hasText:'任务'}).click()
   for(const label of ['领取','提交','退回','通过','需修改'])await page.getByRole('button',{name:label,exact:true}).waitFor()
   await page.getByRole('button',{name:'领取',exact:true}).click()
   assert.equal((await last()).op,'claim');assert.equal((await last()).id,1)
   await page.getByRole('button',{name:'提交',exact:true}).click()
   await page.locator('#task-note').fill('证据：测试通过')
   await shot('task-form')
   await page.getByRole('button',{name:'确认提交',exact:true}).click()
   assert.deepEqual(await last(),{room:'test',action:'',member:'',op:'submit',body:'证据：测试通过',id:2})
   await page.getByRole('button',{name:'需修改',exact:true}).click()
   await page.getByRole('button',{name:'退回修改',exact:true}).click()
   await page.locator('#notice').filter({hasText:'请填写内容'}).waitFor()
   const emptyNotice=await page.locator('#notice').textContent()
   assert.equal(emptyNotice,'请填写内容')
   assert.ok(!emptyNotice.includes('Error'))
   await page.getByRole('button',{name:'取消',exact:true}).click()
   await page.locator('#task-note').waitFor({state:'detached'})
   assert.equal(await page.getByRole('button',{name:'收回',exact:true}).count(),1)
   assert.equal(await page.getByRole('button',{name:'关闭',exact:true}).count(),3)
   const beforeReclaim=await page.evaluate(()=>window.calls.length)
   await page.getByRole('button',{name:'收回',exact:true}).first().click()
   await page.locator('.task-confirm').filter({hasText:'#3'}).waitFor()
   await page.locator('.task-confirm').getByRole('button',{name:'取消',exact:true}).click()
   await page.locator('.task-confirm').waitFor({state:'detached'})
   assert.equal(await page.evaluate(()=>window.calls.length),beforeReclaim)
   await page.getByRole('button',{name:'收回',exact:true}).first().click()
   await page.locator('.task-confirm').filter({hasText:'#3'}).waitFor()
   await page.locator('.task-confirm').getByRole('button',{name:'确认',exact:true}).click()
   await page.locator('.task-confirm').waitFor({state:'detached'})
   assert.equal((await last()).op,'reclaim');assert.equal((await last()).id,3)
   const beforeClose=await page.evaluate(()=>window.calls.length)
   await page.getByRole('button',{name:'关闭',exact:true}).first().click()
   await page.locator('.task-confirm').filter({hasText:'#1'}).waitFor()
   await page.locator('.task-confirm').getByRole('button',{name:'取消',exact:true}).click()
   await page.locator('.task-confirm').waitFor({state:'detached'})
   assert.equal(await page.evaluate(()=>window.calls.length),beforeClose)
   await page.getByRole('button',{name:'关闭',exact:true}).first().click()
   await page.locator('.task-confirm').getByRole('button',{name:'确认',exact:true}).click()
   await page.locator('.task-confirm').waitFor({state:'detached'})
   assert.equal((await last()).op,'close');assert.equal((await last()).id,1)
   // Full access always asks first, and the select shows the real mode until the daemon agrees.
   await page.selectOption('#permission','full')
   assert.equal(await page.inputValue('#permission'),'read')
   await page.locator('.confirm').filter({hasText:'项目外文件'}).waitFor()
   await page.locator('.confirm').getByRole('button',{name:'确认',exact:true}).click()
   assert.equal((await last()).permission,'full')
   await page.waitForFunction(()=>document.querySelector('#permission').value==='full')
    assert.ok(await page.evaluate(()=>document.querySelector('#access').classList.contains('perm-full')))
   // Plans are generated, revised, approved and stopped on the main page, also in a read-only room.
   await page.selectOption('#permission','read')
   await page.waitForFunction(()=>document.querySelector('#permission').value==='read'&&!document.querySelector('#access').classList.contains('perm-full'))
   assert.equal((await last()).permission,'read')
   await page.locator('nav button',{hasText:'计划'}).click()
   await page.getByRole('heading',{name:'计划 v1  ·  待批准'}).waitFor()
   const approvalText=page.getByText('批准后，成员会把所列源码',{exact:false})
   await approvalText.waitFor()
   // The decision is on the first screen, before the tasks, and the rail says one is waiting.
   assert.equal(await page.locator('nav button',{hasText:'计划'}).locator('small').textContent(),'待批准')
   const approveBtn=page.getByRole('button',{name:'批准并执行 v1'})
   const [approvalBox,approveBox]=await Promise.all([approvalText.boundingBox(),approveBtn.boundingBox()])
   assert.ok(approvalBox&&approveBox&&approveBox.y-(approvalBox.y+approvalBox.height)>=8)
   assert.ok(approveBox.y+approveBox.height<(await page.locator('.plan-task').first().boundingBox()).y)
   // Long constraints fold instead of pushing the approval down.
   await page.evaluate(()=>{const p=window.plan;window.short=p;window.plan={...p,version:2,spec:{...p.spec,plan:{...p.spec.plan,constraints:'不要改动接口。\n'.repeat(60)}}}})
   await page.locator('#refresh').click()
   const nextApprove=page.getByRole('button',{name:'批准并执行 v2'})
   await nextApprove.waitFor()
   assert.ok((await nextApprove.boundingBox()).y<700)
   await page.evaluate(()=>{window.plan=window.short})
   await page.locator('#refresh').click()
   await approveBtn.waitFor()
   await page.locator('nav button',{hasText:'想法'}).click()
   await page.getByText('计划 v1 待批准 · 实现登录',{exact:true}).waitFor()
   await page.getByRole('button',{name:'查看计划'}).click()
   await approveBtn.click()
   assert.deepEqual(await last(),{room:'test',action:'plan-approve',member:'',op:'read',body:'',version:1,hash:'h1',repo:'/tmp/demo',test:'node',json:'',goal:''})
   await page.getByText('实现中 · 成员1').waitFor()
   assert.equal(await page.locator('.plan-task',{hasText:'T1 · 写接口'}).locator('details').count(),0)
   assert.equal(await page.locator('.plan-task',{hasText:'T2 · 补校验'}).locator('summary').textContent(),'最近反馈')
   const quotaBanner=await page.evaluate(()=>{
     const d=new Date()
     d.setHours(15,5,0,0)
     const quota={until:d.toISOString(),window:'five-hour',source:'agy usage'}
     window.plan={...window.plan,quota:{...quota,task:'T2'},tasks:[window.plan.tasks[0],{...window.plan.tasks[1],quota,error:'额度耗尽，约 15:05 自动继续'}]}
     return '额度耗尽 · 约 15:05 自动继续（五小时额度）'
   })
   await page.locator('#refresh').click()
   const quotaNotice=page.locator('#content > p.warn',{hasText:quotaBanner})
   await quotaNotice.waitFor()
   assert.equal(await quotaNotice.textContent(),quotaBanner)
   const [planHeadBox,quotaBox]=await Promise.all([page.getByRole('heading',{name:'计划 v1  ·  执行中'}).boundingBox(),quotaNotice.boundingBox()])
   assert.ok(planHeadBox&&quotaBox&&quotaBox.y>=planHeadBox.y+planHeadBox.height-1)
   await page.locator('.plan-task',{hasText:'T2 · 补校验'}).getByText('实现中 · 成员1 · 等待额度',{exact:true}).waitFor()
   assert.equal(await page.locator('.plan-task',{hasText:'T1 · 写接口'}).getByText('等待额度').count(),0)
   const weeklyBanner=await page.evaluate(()=>{
     const now=new Date(),d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+2,9,5,0,0)
     const label=(d.getMonth()+1)+'月'+d.getDate()+'日 09:05'
     const quota={until:d.toISOString(),window:'weekly',source:'agy usage'}
     window.plan={...window.plan,quota:{...quota,task:'T2'},tasks:[window.plan.tasks[0],{...window.plan.tasks[1],quota,error:'额度耗尽，约 '+label+' 自动继续'}]}
     return '额度耗尽 · 约 '+label+' 自动继续（每周额度）'
   })
   await page.locator('#refresh').click()
   await page.locator('#content > p.warn',{hasText:weeklyBanner}).waitFor()
   const stopBtn=page.getByRole('button',{name:'停止执行'})
   assert.equal(await stopBtn.isDisabled(),false)
   await stopBtn.click()
   await page.locator('.confirm').getByRole('button',{name:'确认',exact:true}).click()
   assert.equal((await last()).action,'plan-stop')
   await page.locator('.plan-task',{hasText:'T1 · 写接口'}).getByText('已集成').waitFor()
   assert.equal(await page.locator('#content > p.warn',{hasText:'额度耗尽 · 约'}).count(),0)
   // Finished work folds its requirements and drops its old feedback.
   assert.deepEqual(await page.locator('.plan-task',{hasText:'T1 · 写接口'}).locator('summary').allTextContents(),['查看要求'])
   const fb=page.locator('.plan-task',{hasText:'T2 · 补校验'}).locator('details')
   assert.equal(await fb.locator('summary').textContent(),'最近反馈')
   assert.equal(await fb.evaluate(e=>e.open),false)
   await fb.locator('summary').click()
   assert.equal(await fb.evaluate(e=>e.open),true)
   const fbPre=fb.locator('pre')
   await fbPre.waitFor({state:'visible'})
   const fbText=await fbPre.textContent()
   assert.ok(fbText.includes('门禁失败第 1 行：expected 200 got 500\n门禁失败第 2 行：expected 200 got 500'))
   const fbMetrics=await fbPre.evaluate(el=>{
     const sc=document.querySelector('.scroll'),before=sc.scrollTop
     el.scrollTop=40
     const cs=getComputedStyle(el),root=document.documentElement
     return {
       whiteSpace:cs.whiteSpace,
       overflowY:cs.overflowY,
       scrollable:el.scrollHeight>el.clientHeight,
       scrollTop:el.scrollTop,
       outerUnchanged:sc.scrollTop===before,
       pageOverflow:root.scrollHeight-innerHeight||root.scrollWidth-innerWidth||scrollY
     }
   })
   assert.equal(fbMetrics.whiteSpace,'pre-wrap')
   assert.equal(fbMetrics.overflowY,'auto')
   assert.equal(fbMetrics.scrollable,true)
   assert.ok(fbMetrics.scrollTop>0)
   assert.equal(fbMetrics.outerUnchanged,true)
   assert.equal(fbMetrics.pageOverflow,0)
   await page.getByRole('button',{name:'提出修改'}).click()
   // The JSON stays folded. The plan stays in view while the user writes what to change.
   assert.equal(await page.locator('#plan-json').isVisible(),false)
   await page.locator('.plan-task',{hasText:'T2 · 补校验'}).waitFor()
   assert.match(await page.inputValue('#plan-json'),/"goal": "实现登录"/)
   await page.getByText('直接编辑计划 JSON').click()
   await page.locator('#plan-json').fill(JSON.stringify({...JSON.parse(await page.inputValue('#plan-json')),constraints:'不改接口'}))
   await page.locator('.plan-form summary').filter({hasText:'高级'}).click()
   await page.getByRole('button',{name:'python',exact:true}).click()
   await page.getByRole('button',{name:'校验并保存为新版本'}).click()
   const draft=await last()
   assert.equal(draft.action,'plan-draft');assert.equal(draft.test,'python');assert.match(draft.json,/不改接口/)
   await page.getByRole('heading',{name:'计划 v2  ·  待批准'}).waitFor()
   // The user's idea survives the proposed goal. Answering refines the draft without executing it.
   await page.evaluate(()=>{
     const p=window.plan
     window.plan={...p,goal:'每次回来都要重新填资料',spec:{...p.spec,question:'也要支持新用户注册吗？'}}
   })
   await page.locator('#refresh').click()
   await page.getByText('最初的想法 · 每次回来都要重新填资料',{exact:true}).waitFor()
   await page.getByText('建议目标',{exact:true}).waitFor()
   await page.getByRole('heading',{name:'实现登录',exact:true}).waitFor()
   await page.getByText('也要支持新用户注册吗？',{exact:true}).waitFor()
   await page.getByRole('button',{name:'回答或修改'}).click()
   assert.equal(await page.locator('#plan-change').getAttribute('placeholder'),'也要支持新用户注册吗？')
   assert.equal(await page.getByRole('button',{name:/批准并执行/}).count(),0)
   assert.equal(await page.evaluate(()=>document.activeElement.id),'plan-change')
   const asked=await page.evaluate(()=>window.calls.length)
   await page.getByRole('button',{name:'重新起草'}).click()
   await page.locator('#notice').filter({hasText:'请写下想怎么改'}).waitFor()
   assert.equal(await page.evaluate(()=>window.calls.length),asked)
   // A periodic repaint must not take the cursor or the text from the field.
   await page.locator('#plan-change').fill('先不做注册')
   await shot('plan-form')
   await page.evaluate(()=>{window.plan={...window.plan,error:'上一轮的提示'}})
   await page.getByText('上一轮的提示').waitFor({timeout:6000})
   assert.equal(await page.evaluate(()=>document.activeElement.id),'plan-change')
   assert.equal(await page.inputValue('#plan-change'),'先不做注册')
   await page.getByRole('button',{name:'重新起草'}).click()
   assert.equal((await last()).action,'plan-generate');assert.equal((await last()).change,'先不做注册');assert.equal((await last()).goal,'')
   await shot('plan')
   const blockedRaw=JSON.stringify({goal:'登录',tasks:[{id:'T1',title:'写接口',owner:'离线成员',files:['src/a.js'],inputs:[],deps:[],acceptance:'ok'}]},null,2)
   await page.evaluate(raw=>{window.plan={version:4,status:'blocked',error:'执行者必须在线：离线成员',raw}},blockedRaw)
   await page.locator('#refresh').click()
   await page.getByText('执行者必须在线：离线成员').waitFor()
   await page.getByText('草案没有通过校验',{exact:false}).waitFor()
   assert.equal(await page.inputValue('#plan-json'),blockedRaw)
   await page.getByText('直接编辑计划 JSON').click()
   const editedRaw=blockedRaw.replace('离线成员','成员1')
   await page.locator('#plan-json').fill(editedRaw)
   await page.locator('#refresh').click()
   await page.waitForTimeout(100)
   assert.equal(await page.inputValue('#plan-json'),editedRaw)
   await page.getByRole('button',{name:'校验并保存为新版本'}).click()
   const revised=await last()
   assert.equal(revised.action,'plan-draft')
   assert.equal(revised.json,editedRaw)
   await page.getByRole('heading',{name:'计划 v5  ·  待批准'}).waitFor()
   await page.evaluate(()=>{
     const s=window.plan.spec
     window.plan={
       version:6,status:'blocked',hash:'h3',spec:s,dir:'/tmp/demo-run',
       partial:'/tmp/demo-run/partial.patch',partialTasks:['T1','T2'],
       error:'T3 门禁未通过',
       tasks:[
         {...s.plan.tasks[0],state:'integrated',worker:'成员0',commit:'1111111111'},
         {...s.plan.tasks[1],state:'integrated',worker:'成员1',commit:'2222222222'}
       ]
     }
   })
   await page.locator('#refresh').click()
   await page.getByRole('heading',{name:'计划 v6  ·  受阻'}).waitFor()
   const partialBox=page.locator('#content .box',{hasText:'部分交付补丁'})
   await partialBox.getByRole('heading',{name:'部分交付补丁',exact:true}).waitFor()
   await partialBox.getByText('/tmp/demo-run/partial.patch',{exact:true}).waitFor()
   const partialStyle=await partialBox.evaluate(box=>{
     const path=[...box.querySelectorAll('p')].find(p=>p.textContent==='/tmp/demo-run/partial.patch')
     return {
       hasCopy:!!path&&path.classList.contains('copy'),
       selectable:!!path&&getComputedStyle(path).userSelect!=='none',
       hasWarn:box.classList.contains('warn')||!!box.querySelector('.warn')
     }
   })
   assert.deepEqual(partialStyle,{hasCopy:true,selectable:true,hasWarn:false})
   const partialNote=await partialBox.getByText('已集成 T1、T2',{exact:false}).textContent()
   assert.equal(partialNote,'已集成 T1、T2。可先应用这份补丁，再修订计划；修订后的计划从当时的仓库重新开始。')
   assert.equal(await page.getByText('交付补丁 ·').count(),0)
   await page.evaluate(()=>{window.plan={...window.plan,version:7,status:'cancelled'}})
   await page.locator('#refresh').click()
   await page.getByRole('heading',{name:'计划 v7  ·  已停止'}).waitFor()
   await partialBox.getByText('已集成 T1、T2',{exact:false}).waitFor()
   await page.evaluate(()=>{
     window.plan={
       version:8,status:'done',hash:'h3',spec:window.plan.spec,dir:'/tmp/demo-run',
       patch:'/tmp/demo-run/delivery.patch',tasks:window.plan.tasks
     }
   })
   await page.locator('#refresh').click()
   await page.getByRole('heading',{name:'计划 v8  ·  已交付'}).waitFor()
   await page.getByText('交付补丁 · /tmp/demo-run/delivery.patch',{exact:true}).waitFor({state:'attached'})
   assert.equal(await page.getByText('部分交付补丁').count(),0)
   assert.equal(await page.getByText('/tmp/demo-run/partial.patch').count(),0)
   await page.evaluate(()=>{
     window.plan.branch={name:'roundtable/plan-v8',commit:'1234567890abcdef'}
     window.plan.notice='计划 v7 的改动没有合入'
     window.plan.summary='完成两项任务\n已提交到分支 roundtable/plan-v8（未合并）'
     window.plan.messages=[{seq:1,task:'T1',from:'成员1',to:'全员',kind:'消息',body:'连字符也会被删掉'},{seq:2,task:'T1',from:'成员1',to:'成员0',kind:'审查',body:'通过'}]
   })
   await page.locator('#refresh').click()
   await page.getByText('已提交到分支 roundtable/plan-v8 · 1234567890（未合并）',{exact:true}).waitFor()
   await page.getByText('完成两项任务',{exact:true}).waitFor()
   const delivered=page.locator('#content .box').filter({has:page.getByRole('heading',{name:'交付结果'})})
   await delivered.getByText('git merge roundtable/plan-v8',{exact:false}).waitFor()
   await delivered.getByRole('button',{name:'复制命令'}).waitFor()
   assert.equal(await page.getByText('已提交到分支',{exact:false}).count(),1)
   await delivered.getByText('成员留言 1 条 · 连字符也会被删掉',{exact:true}).click()
   await delivered.getByText('T1 · 成员1　连字符也会被删掉',{exact:true}).waitFor()
   assert.equal(await page.locator('.plan-task').first().isVisible(),false)
   assert.equal(await page.getByRole('button',{name:'提出修改'}).count(),0)
   // Only an unmerged delivery still asks for something.
   const planNav=page.locator('nav button',{hasText:'计划'})
   assert.equal(await planNav.locator('small').count(),0)
   const branchState=async state=>{
     await page.evaluate(state=>{window.plan.branch={...window.plan.branch,state,files:[{path:'src/a.js',added:3,removed:1}]}},state)
     await page.locator('#refresh').click()
   }
   await branchState('open')
   await planNav.getByText('待合入',{exact:true}).waitFor()
   await delivered.getByText('改动 1 个文件 · +3 −1',{exact:true}).waitFor()
   assert.equal(await delivered.getByRole('button',{name:'合入当前分支'}).count(),0)
   await page.evaluate(()=>{window.plan.branch.target='refs/heads/main'})
   await branchState('open')
   await delivered.getByRole('button',{name:'合入当前分支'}).waitFor()
   assert.equal(await delivered.getByText('git merge',{exact:false}).count(),0)
   await delivered.getByRole('button',{name:'合入当前分支'}).click()
   await page.locator('.confirm').getByText('快进合入 main？只改本地，不推送。',{exact:false}).waitFor()
   await page.getByRole('button',{name:'确认',exact:true}).click()
   await delivered.getByText('已合入当前代码 · 分支 roundtable/plan-v8',{exact:true}).waitFor()
   assert.deepEqual(await page.evaluate(()=>{const {action,version,commit,target}=window.calls.at(-1).action?window.calls.at(-1):window.calls.findLast(c=>c.action);return [action,version,commit,target]}),['plan-merge',8,'1234567890abcdef','refs/heads/main'])
   await page.evaluate(()=>{delete window.plan.branch.target})
   await branchState('deleted')
   await delivered.getByText('分支 roundtable/plan-v8 已删除，改动没有合入',{exact:true}).waitFor()
   await branchState('merged')
   await delivered.getByText('已合入当前代码 · 分支 roundtable/plan-v8',{exact:true}).waitFor()
   assert.equal(await delivered.getByText('git merge',{exact:false}).count(),0)
   assert.equal(await planNav.locator('small').count(),0)
   assert.equal(await delivered.getByText('通过').count(),0)
   assert.equal(await page.getByText('待认领',{exact:false}).count(),0)
   assert.equal(await page.getByText('计划 v7 的改动没有合入').count(),0)
   await page.evaluate(()=>{
     delete window.plan.branch
     delete window.plan.summary
     window.plan.branchError='无法创建分支 <test>'
   })
   await page.locator('#refresh').click()
   await page.locator('#content .warn').filter({hasText:'分支交付失败 · 无法创建分支 <test>'}).waitFor()
   assert.equal(await page.getByText('已提交到分支',{exact:false}).count(),0)
   await page.getByText('交付补丁 · /tmp/demo-run/delivery.patch',{exact:true}).waitFor({state:'attached'})
   // Seats, adding a model and team presets live on the main page's 成员 tab.
   await page.locator('nav button',{hasText:'成员'}).click()
   await page.getByRole('heading',{name:'成员 · 7'}).waitFor()
   await page.getByText('已连接 · 2 个模型').waitFor()
   await page.selectOption('#m-list','gpt-y')
   await page.locator('#m-alias').pressSequentially('研究员甲')
   assert.equal(await page.inputValue('#m-alias'),'研究员甲')
   assert.equal(await page.evaluate(()=>document.activeElement.id),'m-alias')
   await page.getByRole('button',{name:'添加并启动 · 研究员甲'}).click()
   const started=await last()
   assert.deepEqual([started.action,started.member,started.provider,started.model,started.effort,started.role],['start','研究员甲','chatgpt','gpt-y','auto','researcher'])
   await page.getByRole('heading',{name:'成员 · 8'}).waitFor()
   await page.getByRole('button',{name:'排除',exact:true}).first().click()
   assert.deepEqual([(await last()).action,(await last()).member],['pause','成员0'])
   await page.getByText(/^已排除 · 本轮剩余/).waitFor()
   await page.getByRole('button',{name:'启用',exact:true}).click()
   assert.deepEqual([(await last()).action,(await last()).member],['resume','成员0'])
   await page.getByRole('button',{name:'启用',exact:true}).waitFor({state:'detached'})
   await page.evaluate(()=>{window.memberFailure=true})
   await page.locator('#refresh').click()
   await page.getByText(/^故障：登录失效 · 本轮剩余/).waitFor()
   await page.getByRole('button',{name:'恢复',exact:true}).click()
   assert.deepEqual([(await last()).action,(await last()).member],['resume','成员0'])
   await page.getByRole('button',{name:'解绑'}).last().click()
   await page.locator('.confirm').getByRole('button',{name:'确认',exact:true}).click()
   assert.deepEqual([(await last()).action,(await last()).member],['detach','研究员甲'])
   await page.getByText('团队预设与导入').click()
   await page.getByRole('heading',{name:'团队预览 · 3 人'}).waitFor()
   assert.deepEqual(await page.locator('#t-mode option').allTextContents(),['仅添加缺少的成员，保持排除','启用这支团队，保留其他成员','仅启用这支团队，排除其他成员'])
   const titleInput=page.locator('#t-title')
   const uniformInput=page.locator('#t-uniform')
   const uniformRow=page.locator('.wf-inline')
   const applyBtn=page.getByRole('button',{name:'应用到全员'})
   await applyBtn.waitFor()
   const [titleBox,uniformBox,uniformRowBox,applyBox]=await Promise.all([
     titleInput.boundingBox(),uniformInput.boundingBox(),uniformRow.boundingBox(),applyBtn.boundingBox()
   ])
   assert.ok(titleBox&&uniformBox&&uniformRowBox&&applyBox)
   assert.ok(Math.abs(titleBox.width-uniformRowBox.width)<4)
   assert.ok(applyBox.width<uniformRowBox.width/2)
   assert.ok(Math.abs((uniformBox.y+uniformBox.height/2)-(applyBox.y+applyBox.height/2))<8)
   assert.ok(applyBox.x>=uniformBox.x+uniformBox.width-1)
   assert.ok(Math.abs((uniformRowBox.x+uniformRowBox.width)-(applyBox.x+applyBox.width))<4)
   const memberRows=page.locator('details.box .divider')
   const rowCount=await memberRows.count()
   assert.equal(rowCount,3)
   for(let i=0;i<rowCount;i++){
     const memberRow=memberRows.nth(i)
     const who=await memberRow.locator('strong').textContent()
     const cfgBtn=page.getByRole('button',{name:'配置 · '+who})
     assert.equal(await cfgBtn.textContent(),'配置')
     assert.equal(await cfgBtn.getAttribute('aria-label'),'配置 · '+who)
     assert.equal(await cfgBtn.getAttribute('title'),'配置 · '+who)
     const [rowBox,btnBox]=await Promise.all([memberRow.boundingBox(),cfgBtn.boundingBox()])
     assert.ok(rowBox&&btnBox&&Math.abs((rowBox.x+rowBox.width)-(btnBox.x+btnBox.width))<4)
   }
   const firstWho=await memberRows.first().locator('strong').textContent()
   await page.getByRole('button',{name:'配置 · '+firstWho}).click()
   const foldBtn=page.getByRole('button',{name:'收起 · '+firstWho})
   await foldBtn.waitFor()
   assert.equal(await foldBtn.textContent(),'收起')
   assert.equal(await foldBtn.getAttribute('title'),'收起 · '+firstWho)
   await page.locator('#t-seat-model').waitFor()
   const [openRowBox,foldBox]=await Promise.all([memberRows.first().boundingBox(),foldBtn.boundingBox()])
   assert.ok(openRowBox&&foldBox&&Math.abs((openRowBox.x+openRowBox.width)-(foldBox.x+foldBox.width))<4)
   await foldBtn.click()
   await page.locator('#t-seat-model').waitFor({state:'detached'})
   await page.getByRole('button',{name:'保存为我的模板'}).click()
   await page.getByText('已保存，可跨项目选用').waitFor()
   assert.equal((await page.evaluate(()=>window.stored['team-templates']))[0].name,'ChatGPT 单入口')
   await page.getByRole('button',{name:'导入并保持排除'}).click()
   const imported=await last()
   assert.equal(imported.action,'team-import');assert.equal(imported.teamMode,'paused');assert.match(imported.json,/ChatGPT 单入口/)
   await shot('members')
   await page.setViewportSize({width:320,height:568})
   const [narrowRowBox,narrowApplyBox]=await Promise.all([uniformRow.boundingBox(),applyBtn.boundingBox()])
   assert.ok(narrowRowBox&&narrowApplyBox&&narrowApplyBox.width<narrowRowBox.width*0.75)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
   await page.setViewportSize({width:1280,height:800})
   await page.getByRole('button',{name:'停止所有房间'}).click()
   await page.locator('.confirm').getByRole('button',{name:'确认',exact:true}).click()
   assert.equal((await last()).action,'service-stop')
   await page.getByRole('button',{name:'启动后台'}).first().waitFor()
   // Opening, creating and entering projects moved from the sidebar to the rail.
   await page.selectOption('#project','+')
   await page.waitForFunction(()=>document.querySelectorAll('#recent option').length===2)
   await page.getByRole('button',{name:'浏览…'}).click()
   assert.equal(await page.inputValue('#path'),'/tmp/picked')
   await page.getByRole('button',{name:'新建 Git 项目'}).click()
   await page.locator('#switch').waitFor({state:'hidden'})
   assert.deepEqual((await page.evaluate(()=>window.projects)).map(x=>x.mode+':'+(x.path||x.room||'')),['list:','browse:','create:/tmp/picked'])
   await page.selectOption('#project','+')
   await page.getByRole('button',{name:'进入',exact:true}).click()
   assert.equal((await page.evaluate(()=>window.projects.at(-1))).room,'test')
   await page.selectOption('#project','+')
   await page.getByRole('button',{name:'新建空目录'}).click()
   await page.locator('#notice').filter({hasText:'请填写项目目录'}).waitFor()
   await page.getByRole('button',{name:'收起'}).click()
   // One goal, two routes. Switching uses the original goal without classifying again.
   // Set up the mock directly. The header only offers #start while offline.
   await page.evaluate(async()=>{
     window.routes=[];window.route='research';window.noProject=true
     await window.orca.plugin.request('room',{room:'test',op:'read',action:'service-start'})
   })
   await page.locator('#refresh').click()
   await page.locator('#state').filter({hasText:'在线'}).waitFor()
   await page.locator('#access').waitFor({state:'hidden'})
   const goal=page.locator('#compose textarea')
   const begin=page.getByRole('button',{name:'开始',exact:true})
   await goal.fill('分析缓存')
   await begin.click()
   assert.deepEqual(await page.evaluate(()=>window.routes),[{room:'test',goal:'分析缓存'}])
   assert.equal((await last()).action,'research')
   assert.equal((await last()).body,'分析缓存')
   // Untouched seats and budget are left to the scheduler.
   assert.ok(!('participants' in await last())&&!('all' in await last()))
   assert.equal((await last()).budget,0)
   // An empty room forms its team from the goal alone.
   await page.evaluate(()=>{window.clearTeam=true})
   await page.locator('#refresh').click()
   await page.getByText('会自动组队').waitFor({state:'attached'})
   await goal.fill('没有团队的目标')
   await begin.click()
   await page.waitForFunction(()=>window.calls.at(-1).body==='没有团队的目标')
   assert.deepEqual(await page.evaluate(()=>window.calls.slice(-2).map(c=>c.action)),['team-auto','research'])
   await page.evaluate(()=>{window.routes.pop()})
   await page.evaluate(()=>{window.route='plan'})
   await goal.fill('修复缓存')
   const before=await page.evaluate(()=>window.calls.length)
   await begin.click()
   await page.locator('#notice').filter({hasText:'干净的 Git 仓库'}).waitFor()
   assert.equal(await goal.inputValue(),'修复缓存')
   assert.equal(await page.evaluate(()=>window.calls.length),before)
   await page.evaluate(()=>{window.noProject=false})
   await page.locator('#refresh').click()
   await page.locator('#access').waitFor()
   assert.equal(await page.locator('#setup details.advanced').evaluate(e=>e.open),false)
   await begin.click()
   await page.getByText('overlap T2 补依赖').waitFor()
   await page.getByText('必需 · 单测 · node --test · 600 秒').waitFor({state:'attached'})
   const generated=await last()
   assert.equal(generated.action,'plan-generate')
   assert.equal(generated.goal,'修复缓存')
   assert.equal(generated.repo,await page.evaluate(()=>window.plan.spec.repo))
   assert.ok(!('test' in generated))
   assert.deepEqual(await page.evaluate(()=>window.routes),[
     {room:'test',goal:'分析缓存'},{room:'test',goal:'修复缓存'},{room:'test',goal:'修复缓存'}
   ])
   await page.getByRole('button',{name:'改为研究'}).click()
   assert.equal((await last()).action,'research')
   assert.equal((await last()).body,'修复缓存')
   assert.equal(await page.evaluate(()=>window.routes.length),3)
   await page.getByRole('button',{name:'据此生成计划'}).click()
   assert.equal((await last()).action,'plan-generate')
   assert.equal((await last()).goal,'修复缓存')
   assert.equal(await page.evaluate(()=>window.routes.length),3)
   await page.evaluate(()=>{window.plan.status='done';window.plan.gateNotes=['已跳过可选检查']})
   await page.locator('#refresh').click()
   await page.getByText('已跳过可选检查').waitFor()
   // The user approves what counts as finished. The script stays folded and is shown as text.
   await page.evaluate(()=>{
     const spec=structuredClone(window.plan.spec)
     spec.plan.tasks[0].checks=[{name:'登录返回 <b>200</b>',expect:'new',script:'const tag="<img>"'},{name:'旧接口可用',expect:'keep',script:'1'}]
     window.beforeChecks=window.plan
     window.plan={version:12,status:'draft',hash:'h',spec,forecast:{text:'预计 30 分钟完成 2 个任务',wait:new Date(Date.now()+3600000).toISOString(),unknown:['成员1']}}
   })
   await page.locator('#refresh').click()
   await page.getByText('预计 30 分钟完成 2 个任务').waitFor()
   await page.getByText('额度不足以现在开始').waitFor()
   await page.getByText('成员1 的额度读取不到').waitFor()
   const checked=page.locator('.plan-task',{hasText:'T1 · 写接口'})
   await checked.getByText('• 登录返回 <b>200</b>',{exact:true}).waitFor()
   await checked.getByText('• 旧接口可用（保持不变）',{exact:true}).waitFor()
   assert.equal(await checked.getByText('const tag="<img>"').isVisible(),false)
   await checked.getByText('查看检查脚本').click()
   assert.equal(await checked.getByText('const tag="<img>"').isVisible(),true)
   assert.equal(await page.locator('.plan-task',{hasText:'T2 · 补校验'}).getByText('查看检查脚本').count(),0)
   await page.evaluate(()=>{
     const {spec}=window.plan,tasks=structuredClone(spec.plan.tasks)
     tasks[0].checks[0].before='pass';tasks[0].checks[1].before='fail'
     window.plan={version:12,status:'running',spec,tasks:tasks.map(t=>({...t,state:'working'}))}
   })
   await page.locator('#refresh').click()
   await checked.getByText('改动前已经通过，不能证明改动有效').waitFor()
   await checked.getByText('改动前就不通过，已跳过，请人工核对').waitFor()
   await page.evaluate(()=>{window.plan=window.beforeChecks})
   await page.locator('#refresh').click()
   await page.getByText('已跳过可选检查').waitFor()
   const question='校验 <input> 失败，放弃还是重试？'
   await page.evaluate(question=>{
     const spec=window.plan.spec
     window.plan={version:12,status:'blocked',spec,tasks:[
       {...spec.plan.tasks[0],state:'integrated'},
       {...spec.plan.tasks[1],state:'blocked',decide:true,question}
     ]}
   },question)
   await page.locator('#refresh').click()
   const pendingTask=page.locator('.plan-task',{hasText:'T2 · 补校验'})
   const drop=pendingTask.getByRole('button',{name:'放弃该任务',exact:true})
   const retry=pendingTask.getByRole('button',{name:'再试一次',exact:true})
   await pendingTask.getByText(question,{exact:true}).waitFor()
   assert.equal(await page.locator('.plan-task',{hasText:'T1 · 写接口'}).getByRole('button').count(),0)
   const decisions=()=>page.evaluate(()=>window.calls.filter(c=>c.action==='plan-decide'))
   const expected={room:'test',op:'read',action:'plan-decide',member:'',body:'',version:12,task:'T2'}
   await retry.click()
   await page.getByRole('heading',{name:'计划 v12  ·  执行中'}).waitFor()
   assert.deepEqual(await decisions(),[{...expected,choice:'retry'}])
   assert.equal(await drop.count(),0)
   await page.evaluate(()=>{window.plan.status='blocked'})
   await page.locator('#refresh').click()
   await drop.click()
   const confirmDrop=page.locator('.confirm').filter({hasText:'T2'})
   await confirmDrop.getByRole('button',{name:'取消',exact:true}).click()
   await drop.click()
   await confirmDrop.waitFor()
   assert.equal((await decisions()).length,1)
   await confirmDrop.getByRole('button',{name:'确认',exact:true}).click()
   await page.getByRole('heading',{name:'计划 v12  ·  执行中'}).waitFor()
   assert.deepEqual(await decisions(),[{...expected,choice:'retry'},{...expected,choice:'drop'}])
   await page.evaluate(async()=>{
     window.plan.status='blocked'
     await window.orca.plugin.request('room',{room:'test',op:'read',action:'service-stop'})
   })
   await page.locator('#refresh').click()
   await page.locator('#state').filter({hasText:'离线'}).waitFor()
   await pendingTask.getByText(question,{exact:true}).waitFor()
   assert.ok(await drop.isDisabled())
   assert.ok(await retry.isDisabled())
   await checkSwitches(browser)
   console.log('PASS 24 studio layouts: scroll containment, rail, footer and offline controls; edits, task actions, permission, plans, members and projects on the main page')
 }finally{await browser.close()}
}

// Keep the layout fixture's action-only log intact. Here every request records its
// input and takes a snapshot BEFORE waiting, so late replies really are stale.
function raceHost(initial){
 const calls=[],handlers={},queue=[],holds=[],versions={},histories={}
 const q=s=>document.querySelector(s)
 function hold(name,room){
   const h={name,room}
   queue.push(h);holds.push(h)
   return h
 }
 window.gate=(name,input,snapshot)=>{
   calls.push({name,...input})
   const i=queue.findIndex(h=>h.name===name&&h.room===input.room)
   if(i<0)return Promise.resolve(snapshot)
   const [h]=queue.splice(i,1)
   return new Promise((resolve,reject)=>{
     h.resolve=()=>resolve(snapshot)
     h.reject=()=>reject(Error('失败-'+name+'-'+input.room))
   })
 }
 function snapshot(name,{room:r,op,mode}){
   if(name==='studio-list')return {current:'A',rooms:['A','M','B','C'].map(room=>({room}))}
   if(name==='project')return mode==='list'?{paths:[]}:{room:r}
   if(name==='workflows')return {items:[{id:r,name:'模板'+r,builtin:true}]}
   if(name==='studio-history')return {items:[{round:r,question:'历史'+r+(histories[r]=(histories[r]||0)+1),phases:[]}]}
   if(name==='report')return {documents:[{label:'公开',who:'成员',body:'报告'+r}]}
   if(name==='message-page')return {text:'全文'+r,pages:1}
   if(name==='oauth')return {authorized:true,pending:false,notice:''}
   if(name==='models')return {ids:[],source:''}
   if(name!=='room')return {}
   if(op==='approve')versions[r]=(versions[r]||0)+1
   const v=versions[r]||0
   return {room:r,online:true,cursor:v,project:{name:r==='new'?'新项目':r,path:r},projectRead:true,peers:[],
     tasks:[{id:3,title:'任务'+r+v,state:'review',owner:'成员',result:'完成'}],
     events:[{seq:1,who:'成员',op:'say',at:'',body:'摘要'+r,detail:'k'}],
     study:window.studies[r],plan:window.testPlan}
 }
 window.studies={}
 window.calls=calls
 window.orca={
   document:{get:()=>window.gate('init',{}, {})},
   storage:{get:async()=>null,set:async()=>{},onDidChange:()=>({dispose(){}})},
   plugin:{on:(name,fn)=>{handlers[name]=fn;return {dispose(){}}},
     request:(name,input)=>window.gate(name,input,snapshot(name,input))}
 }
 function pick(id){q('#project').value=id;q('#project').dispatchEvent(new Event('change'))}
 function button(label){
   const b=[...document.querySelectorAll('button')].find(x=>x.textContent===label)
   if(!b||b.disabled)throw Error('不可点击 '+label)
   b.click()
 }
 Object.assign(window,{
   hold,holds,hostOpen:room=>handlers['studio.open']({room}),pick,button,
   // Page numbers, in the order the rail shows them.
   go:n=>document.querySelectorAll('nav button')[[0,3,1,2,4,5].indexOf(n)].click(),
   enterM:()=>{pick('+');q('#room-name').value='M';q('#enter').click()},
   refreshPage:()=>q('#refresh').click(),
   inspectRoom:()=>({
     id:q('#project').value,title:q('h1').textContent,notice:q('#notice').textContent,
     content:q('#content').textContent,flows:q('#flow').textContent,
     approvals:calls.filter(c=>c.op==='approve').map(c=>[c.room,c.id]),
     reads:calls.filter(c=>c.name==='room'&&c.op==='read'&&!c.action).length,
     calls:calls.length,draft:q('textarea').value
   })
 })
 if(initial)hold(initial,['init','studio-list'].includes(initial)?undefined:'A')
}
async function checkSwitches(browser){
 const script=bundle('src/orca/studio.ts')
 const page=await browser.newPage()
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.clock.install({time:new Date('2026-01-01T00:00:00Z')})
 await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'))
 const run=(fn,arg)=>page.evaluate(fn,arg)
 const state=()=>run(()=>inspectRoom())
 const tick=()=>page.clock.runFor(4000)
 const release=(i,fail=false)=>run(([i,fail])=>holds[i][fail?'reject':'resolve'](),[i,fail])
 const start=async(initial=null)=>{
   await page.reload()
   await run(raceHost,initial)
   await page.addScriptTag({content:script})
   if(!initial)await page.locator('nav button').first().waitFor({timeout:4000})
 }
 const checkRoom=async id=>{
   const s=await state()
   assert.equal(s.id,id)
   assert.ok(s.title.endsWith(' · '+id),s.title)
   assert.equal(await run(()=>calls.filter(c=>c.name==='studio-focus').at(-1)?.room),id)
 }
 const approve=async id=>{
   await run(()=>{go(2);button('通过')})
   assert.deepEqual((await state()).approvals.at(-1),[id,3])
 }
 const slowA=async()=>{
   await start()
   await run(()=>{go(2);hold('room','A')})
   await tick()
 }
 // 1. Neither order may replay the approval on the eventual destination.
 for(const order of [[0,1],[1,0]]){
   await slowA()
   await run(()=>{hold('studio-list');hostOpen('B');button('通过')})
   const pending=await state()
   assert.equal(pending.id,'B')
   assert.equal(pending.title,'切换中→B')
   assert.equal(pending.notice,'正在切换，未发送')
   await tick()
   assert.equal((await state()).calls,pending.calls)
   for(const i of order)await release(i)
   await checkRoom('B')
   assert.deepEqual((await state()).approvals,[])
 }
 // 1a. A project opened for the first time is missing from the list and still shows its name.
 await start()
 await run(()=>hostOpen('new'))
 await page.waitForFunction(()=>document.querySelector('#project').selectedOptions[0]?.text==='新项目')
 assert.equal((await state()).title,'想法 · 新项目')
 // 1b. A write already dispatched stays with A.
 await start()
 await run(()=>{go(2);hold('room','A');button('通过');hostOpen('B')})
 await release(0)
 await checkRoom('B')
 await run(()=>go(2))
 assert.match((await state()).content,/任务B0/)
 assert.deepEqual((await state()).approvals,[['A',3]])
 // 2, 9. Project resolution and rejection are equally stale.
 for(const fail of [false,true]){
   await slowA()
   await run(()=>{hold('project','M');enterM()})
   assert.equal((await state()).title,'切换中→M')
   await run(()=>hostOpen('B'))
   await checkRoom('B')
   await release(1,fail);await release(0)
   await checkRoom('B')
   assert.doesNotMatch((await state()).notice,/失败/)
 }
 // 3. Known selection commits in the original event, before the next open.
 await slowA()
 await run(()=>{pick('M');hold('studio-list');hostOpen('B')})
 await release(1,true);await release(0)
 await checkRoom('M')
 assert.match((await state()).notice,/失败-studio-list/)
 await approve('M')
 // 4. Directory UI does not cancel navigation. Opening the committed room does.
 await slowA()
 await run(()=>{hold('studio-list');hostOpen('B');pick('+');document.querySelector('#close-switch').click()})
 assert.equal((await state()).id,'B')
 await run(()=>hostOpen('A'))
 await release(1);await release(0)
 await checkRoom('A');await approve('A')
 // 5. A failed navigation leaves B's outstanding template read valid.
 await start()
 await run(()=>{hold('workflows','B');hostOpen('B')})
 await run(()=>{hold('studio-list');hostOpen('A')})
 await release(1,true);await release(0)
 await checkRoom('B')
 assert.match((await state()).flows,/模板B/)
 const reads=(await state()).reads
 await run(()=>refreshPage())
 assert.equal((await state()).reads,reads+1)
 // 6. History stays selected, with only C's results and errors.
 await start()
 await run(()=>{hold('workflows','B');hold('studio-history','B');hostOpen('B')})
 await run(()=>{go(4);hostOpen('C')})
 await release(0,true);await release(1,true)
 await checkRoom('C')
 assert.match((await state()).content,/历史C1/)
 assert.doesNotMatch((await state()).notice,/失败/)
 // 7. Both host callbacks run in the same stack.
 await start()
 await run(()=>{hostOpen('A');hostOpen('B')})
 await checkRoom('B');await approve('B')
 // 8, 19. Each resource fails independently, with both recovery paths.
 for(const resource of ['studio-list','room','workflows'])for(const manual of [true,false]){
   await start(resource)
   await release(0,true)
   assert.match((await state()).notice,new RegExp('失败-'+resource))
   if(manual)await run(()=>refreshPage())
   else await tick()
   await checkRoom('A')
   assert.equal(await run(name=>calls.filter(c=>c.name===name).length,resource),2)
   assert.match((await state()).flows,/模板A/)
   await run(()=>go(2))
   assert.match((await state()).content,/任务A0/)
 }
 // 10. A command overtakes a poll, and its follow-up read wins.
 await slowA()
 await run(()=>button('通过'))
 assert.match((await state()).content,/任务A1/)
 assert.equal((await state()).reads,3)
 await release(0)
 assert.match((await state()).content,/任务A1/)
 // 11. The two B requests must have distinct identities.
 await start()
 await run(()=>{for(const r of ['B','C','B']){hold('studio-list');hostOpen(r)}})
 await release(2);await release(0);await release(1)
 await checkRoom('B')
 assert.deepEqual(await run(()=>calls.filter(c=>c.name==='studio-focus').map(c=>c.room)),['A','B'])
 // 12. Reuse a round and a message key across rooms.
 for(const fail of [false,true]){
   await start()
   await run(()=>{
     studies.A=studies.B={round:'shared',phase:'done',question:'问题',revealed:['summary'],status:[]}
     hold('report','A');refreshPage()
   })
   await run(()=>{go(1);hold('message-page','A');button('展开全文');hostOpen('B')})
   await release(0,fail);await release(1,fail)
   assert.doesNotMatch((await state()).notice,/失败/)
   assert.match((await state()).content,/报告B/)
   assert.doesNotMatch((await state()).content,/报告A|全文A/)
   await run(()=>{go(1);button('展开全文')})
   assert.match((await state()).content,/全文B/)
 }
 // 13. The first asynchronous initialization step is still suspended.
 await start('init')
 await run(()=>hostOpen('B'))
 await checkRoom('B')
 const initReads=(await state()).reads
 await tick()
 assert.equal((await state()).reads,initReads+1)
 await release(0)
 await checkRoom('B')
 // 14. Even whitespace in an unsent draft survives.
 await start()
 await run(()=>{go(1);hold('studio-list');hostOpen('B')})
 const before=(await state()).calls
 await run(()=>{
   const input=document.querySelector('textarea')
   input.value=' 草稿 '
   input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true}))
 })
 assert.equal((await state()).calls,before)
 assert.equal((await state()).draft,' 草稿 ')
 await release(0)
 await run(()=>hostOpen('A'))
 await run(()=>go(1))
 assert.equal((await state()).draft,' 草稿 ')
 // 15. Research controls also share the write guard.
 await start()
 await run(()=>{
   studies.A={phase:'answer',total:3,round:'r',question:'问题',revealed:[],status:[{who:'成员',state:'需重试'}]}
   refreshPage()
 })
 await run(()=>{hold('studio-list');hostOpen('B')})
 const research=(await state()).calls
 await run(()=>{button('重试');button('跳过');button('取消研究')})
 assert.equal((await state()).calls,research)
 assert.equal((await state()).notice,'正在切换，未发送')
 await release(0)
 // 16. Later history wins within the same room.
 await start()
 await run(()=>{hold('studio-history','A');go(4);refreshPage()})
 await release(0)
 assert.match((await state()).content,/历史A2/)
 assert.doesNotMatch((await state()).content,/历史A1/)
 // 17. A's finally cannot unlock B.
 await start()
 await run(()=>{go(2);hold('room','A');button('通过');hostOpen('B')})
 await run(()=>{go(2);hold('room','B');button('通过')})
 await release(0)
 await run(()=>button('通过'))
 assert.deepEqual((await state()).approvals,[['A',3],['B',3]])
 await release(1)
 assert.match((await state()).content,/任务B1/)
 // 18. Suppress ticks during approval as well as an older in-flight snapshot.
 await slowA()
 await run(()=>{hold('room','A');button('通过')})
 const during=(await state()).reads
 await tick()
 assert.equal((await state()).reads,during)
 await release(1);await release(0)
 assert.equal((await state()).reads,during+1)
 assert.match((await state()).content,/任务A1/)
 await start()
 await run(()=>go(3))
 // Execute the sidebar's actual formatter without a JSX runtime.
 const panel=readFileSync('src/orca/panel.tsx','utf8')
 const formatter=['quotaTime','quotaNotice'].map(name=>panel.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0]).join('\n')
 const sidebar=new Function(stripTypeScriptTypes(formatter)+'\nreturn quotaNotice')()
 for(const status of ['running','cancelled','blocked'])for(const taskLevel of [true,false]){
   const quota={until:new Date().toISOString(),window:'weekly',source:'test'}
   const task={id:'T1',title:'任务',owner:'成员',inputs:[],files:[],deps:[],acceptance:'完成',state:'working'}
   const plan={status,version:1,spec:{repo:'repo',base:'base',people:[],command:[],plan:{goal:'目标',tasks:[task]}},
     tasks:[taskLevel?{...task,quota}:task],quota:taskLevel?undefined:quota}
   await run(p=>{window.testPlan=p;refreshPage()},plan)
   const text=(await state()).content
   assert.equal(text.includes('等待额度'),taskLevel&&status==='running')
   assert.equal(text.includes('额度耗尽'),!taskLevel&&status==='running')
   assert.equal(sidebar(plan).includes('等待额度至'),status==='running')
 }
 assert.deepEqual(errors,[])
 await page.close()
}
check().catch(e=>{console.error(e);process.exitCode=1})
