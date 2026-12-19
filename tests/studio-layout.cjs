// Run from the repository root with Node 22.13+, Playwright and Chrome.
const {chromium}=require('playwright')
const {stripTypeScriptTypes}=require('node:module')
const {readFileSync}=require('node:fs')
const assert=require('node:assert/strict')

async function check(){
 const browser=await chromium.launch({channel:'chrome'})
 try{
   const page=await browser.newPage()
   page.setDefaultTimeout(4000)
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
     const spec={repo:'/tmp/demo',base:'abc1234567890',command:['node','--test'],people:[{who:'成员0',runtime:'claude',model:'opus',role:'architect',effort:'auto'},{who:'成员1',runtime:'codex',model:'',role:'engineer',effort:'auto'}],plan:{goal:'实现登录',constraints:'',coordinator:'',tasks:[{id:'T1',title:'写接口',owner:'成员1',inputs:[],files:['src/a.js'],deps:[],acceptance:'测试通过'}]}}
     window.plan={version:1,status:'draft',hash:'h1',spec}
     window.calls=[]
     window.orca={document:{get:async()=>({})},plugin:{on:()=>{},request:async(name,input)=>{
       if(name==='studio-list')return {current:'test',rooms:[{room:'test',project}]}
       if(name==='workflows')return {items:[]}
       if(name==='report')return {documents:[{label:'A',who:'成员0',body:'正文\n'.repeat(200)}]}
       if(name==='room'&&(input.action||input.op!=='read'))window.calls.push(input)
       if(input.action==='service-start')online=true
       if(input.action==='permission'){permission=input.permission;edits=[]}
       if(input.action==='apply-edit')edits=edits.filter(e=>e.id!==input.editId)
       if(input.action==='plan-approve')window.plan={...window.plan,status:'running',tasks:[{...spec.plan.tasks[0],state:'working',worker:'成员1'}]}
       if(input.action==='plan-stop')window.plan={...window.plan,status:'cancelled'}
       if(input.action==='plan-draft'||input.action==='plan-generate')window.plan={version:window.plan.version+1,status:'draft',hash:'h2',spec}
       return {room:'test',project,permission,edits,projectRead:true,peers,study,online,tasks,events:[],plan:window.plan}
     }}}
   })
   const vendor=readFileSync('src/vendor/temml.js','utf8').replace('export default temml','')
   // Inline the studio's small relative modules, which Orca bundles into the editor frame.
   const studio=readFileSync('src/studio.ts','utf8').replace(/^import temml from .*$/m,'')
     .replace(/^import \{([^}]+)\} from '\.\/([\w-]+\.mjs)'$/gm,(_,names,file)=>
       'const {'+names+'}=(()=>{'+readFileSync('src/'+file,'utf8').replace(/^export /gm,'')+'\nreturn {'+names+'}})()')
   await page.addScriptTag({content:vendor+'\n'+stripTypeScriptTypes(studio)})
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
   // Approvals and task actions live on the main page, not only in the sidebar.
   await page.setViewportSize({width:1280,height:800})
   const last=()=>page.evaluate(()=>window.calls.at(-1))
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
   await page.getByRole('button',{name:'取消',exact:true}).click()
   await page.locator('#task-note').waitFor({state:'detached'})
   // Full access always asks first, and the select shows the real mode until the daemon agrees.
   await page.selectOption('#permission','full')
   assert.equal(await page.inputValue('#permission'),'read')
   await page.locator('.confirm').filter({hasText:'项目外文件'}).waitFor()
   await page.locator('.confirm').getByRole('button',{name:'确认',exact:true}).click()
   assert.equal((await last()).permission,'full')
   await page.waitForFunction(()=>document.querySelector('#permission').value==='full')
   // Plans are generated, revised, approved and stopped on the main page.
   await page.locator('nav button',{hasText:'计划'}).click()
   await page.getByRole('heading',{name:'计划 v1  ·  待批准'}).waitFor()
   await page.getByText('批准后将向对应模型发送',{exact:false}).waitFor()
   await page.getByRole('button',{name:'批准并执行 v1'}).click()
   assert.deepEqual(await last(),{room:'test',action:'plan-approve',member:'',op:'read',body:'',version:1,hash:'h1',repo:'/tmp/demo',test:'node',json:'',goal:''})
   await page.getByText('实现中 · 成员1').waitFor()
   await page.getByRole('button',{name:'停止执行'}).click()
   await page.locator('.confirm').getByRole('button',{name:'确认',exact:true}).click()
   assert.equal((await last()).action,'plan-stop')
   await page.getByRole('button',{name:'修订计划'}).click()
   assert.match(await page.inputValue('#plan-json'),/"goal": "实现登录"/)
   await page.locator('#plan-json').fill(JSON.stringify({...JSON.parse(await page.inputValue('#plan-json')),constraints:'不改接口'}))
   await page.getByRole('button',{name:'python',exact:true}).click()
   await page.getByRole('button',{name:'校验并保存为新版本'}).click()
   const draft=await last()
   assert.equal(draft.action,'plan-draft');assert.equal(draft.test,'python');assert.match(draft.json,/不改接口/)
   await page.getByRole('heading',{name:'计划 v2  ·  待批准'}).waitFor()
   await page.getByRole('button',{name:'修订计划'}).click()
   // A periodic repaint must not take the cursor or the text from the goal field.
   await page.locator('#plan-goal').fill('补充注册流程')
   await shot('plan-form')
   await page.evaluate(()=>{window.plan={...window.plan,error:'上一轮的提示'}})
   await page.getByText('上一轮的提示').waitFor({timeout:6000})
   assert.equal(await page.evaluate(()=>document.activeElement.id),'plan-goal')
   assert.equal(await page.inputValue('#plan-goal'),'补充注册流程')
   await page.getByRole('button',{name:'生成草案'}).click()
   assert.equal((await last()).action,'plan-generate');assert.equal((await last()).goal,'补充注册流程')
   await shot('plan')
   console.log('PASS 24 studio layouts: scroll containment, rail, footer and offline controls; edits, task actions, permission and plans on the main page')
 }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1})
