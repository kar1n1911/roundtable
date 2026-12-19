import {resetTeams,teamPanel} from './team-panel'
import {fields,planPanel,resetPlan} from './plan-panel'
import {atom,Badge,Box,Button,Card,Heading,Input,plugin,read,Row,set,Stack,Text,Textarea,type PanelContext} from 'orca'
import {members,resetMembers,oauth,pollOAuth,syncOAuth} from './members'
import type {Room} from './protocol'
import {USER} from './identity.mjs'
const confirmFull=atom(false)
const draft=atom(''), name=atom('project','main',{persist:'plugin'}),data=atom<Room|null>(null),err=atom(''),busy=atom(false)
const expanded=atom<{room:string,key:string,page:number,pages:number,text:string}|null>(null)
let revision=0
async function expand(key:string,page:number){
 const room=read(name),token=++revision
 if(page<0){set(expanded,null);return}
 try{
   const result=await plugin.request('message-page',{room,key,page})
   if(token===revision&&read(name)===room){set(expanded,{room,key,page,...result});set(err,'')}
 }catch(e){if(token===revision)set(err,String(e))}
}
function message(text:string,key?:string){
 const x=read(expanded)
 if(!key)return <Text>{text}</Text>
 if(!x||x.room!==read(name)||x.key!==key)return <Stack gap="xs">
   <Text>{text}</Text><Button variant="ghost" onPress={()=>expand(key,0)}>查看全文</Button>
 </Stack>
 return <Stack gap="xs">
   <Text>{x.text}</Text>
   <Row wrap>
     {x.pages>1&&<Button disabled={x.page===0} onPress={()=>expand(key,x.page-1)}>上一页</Button>}
     {x.pages>1&&<Text>{x.page+1} / {x.pages}</Text>}
     {x.pages>1&&<Button disabled={x.page+1>=x.pages} onPress={()=>expand(key,x.page+1)}>下一页</Button>}
     <Button variant="ghost" onPress={()=>expand(key,-1)}>收起全文</Button>
   </Row>
 </Stack>
}
const docs=atom<{round:string,phase:string,documents:{label:string,who:string,body:string}[]}|null>(null)
async function openReport(round:string,phase:string){
 if(read(docs)?.phase===phase&&read(docs)?.round===round){set(docs,null);return}
 try{
   const report=await plugin.request('report',{room:read(name),round,phase})
   set(docs,{round,phase,documents:report.documents})
 }catch(e){set(err,String(e))}
}
const labels:Record<string,string>={question:'研究题目',answer:'独立作答',review:'交叉审查',verify:'分歧复核',summary:'综合结论',cancelled:'已取消',say:'发言',task:'新任务',claim:'领取',release:'退回',submit:'提交',approve:'通过',reject:'需修改',open:'待领取',working:'进行中',done:'完成'}
async function send(op='read',id?:number,member='',action='',config?:{effort:string,provider:string,role:string,model:string,session:string,port:string},team?:{json:string,teamMode:string},option?:string){
 if(read(busy))return false
 set(busy,true)
 const room=read(name),body=read(draft)
 try{
   const next=await plugin.request('room',{room,op,member,action,...(action.endsWith('-research')?{round:read(data)?.study?.round}:{}),...(team??{}),...(action==='permission'?{permission:option}:action.endsWith('-edit')?{editId:option}:{}),...(action.startsWith('plan-')?fields(read(data),action,body):{}),...(config?{provider:config.provider,effort:config.effort,model:config.model.trim(),session:config.session.trim(),role:config.role,port:config.port}:{}),id:id??0,body:action==='research'?body:['submit','task','say','reject'].includes(op)?body:''})
   if(room===read(name))set(data,next)
   if(next.oauth)void syncOAuth(next.oauth,true)
   if((action==='research'||['submit','task','say','reject'].includes(op))&&body===read(draft))set(draft,'')
   set(err,'');return true
 }catch(e){set(err,String(e));return false}finally{set(busy,false)}
}
const page=atom('讨论'),choosing=atom(false),more=atom(false),roomInput=atom(''),path=atom('')
const options=atom<{current?:string,paths:string[],available?:boolean}>({paths:[]})
const drafts=new Map<string,string>()
async function choose(mode:string,dir?:string){
 if(read(busy))return
 set(busy,true);set(err,'')
 try{
   const result=await plugin.request('project',{mode,path:dir??'',room:read(roomInput).trim()})
   if(mode==='browse'){
     if(result.path)set(path,result.path)
     return
   }
   if(mode==='list'){
     set(options,{...result,paths:result.paths??[]});set(choosing,true);set(roomInput,read(name))
     return
   }
   if(!result.room)throw Error('未找到房间')
   const room=result.room
   const next=await plugin.request('room',{room,op:'read'})
   if(room!==read(name)){
     drafts.set(read(name),read(draft));set(draft,drafts.get(room)||'')
     set(confirmFull,false);resetPlan();revision++;set(expanded,null);set(docs,null);resetMembers();resetTeams()
   }
   set(name,room);set(data,next);set(page,'讨论');set(choosing,false);set(path,'');set(more,false)
 }catch(e){set(err,String(e))}finally{set(busy,false)}
}
export function setup(ctx:PanelContext){
 ctx.subscriptions.push(plugin.on('studio.panel',async({room})=>{
   if(read(busy)||room===read(name))return
   set(roomInput,room)
   await choose('room')
 }))
 ctx.subscriptions.push(plugin.on('oauth.changed',state=>syncOAuth(state)))
 void send()
 const authTimer=setInterval(pollOAuth,1500)
 ctx.subscriptions.push({dispose:()=>clearInterval(authTimer)})
 const timer=setInterval(()=>{if(read(data)?.room===read(name)&&!read(err))void send()},4000)
 ctx.subscriptions.push({dispose:()=>clearInterval(timer)})
}
function tabTo(v:string){
 set(page,v)
 if(v==='成员')return oauth()
}
export default function Panel(){
 const d=read(data),ready=d?.room===read(name),lock=read(busy),blank=!read(draft).trim()
 const executing=['running','planning'].includes(d?.plan?.status??'')
 const study=d?.study,active=executing||!!study&&!['done','cancelled'].includes(study.phase)
 const opened=read(docs)
 const count=d?.peers?.filter(p=>!p.paused).length??0
 const tab=read(page),picker=read(choosing),menu=read(options)
 const project=d?.project
 const mode=d?.permission||'read'
 const select=(value:string)=>{
   set(confirmFull,false)
   return send('read',0,'','permission',undefined,undefined,value)
 }
 const feed=[
   ...(d?.events??[]).map(e=>({key:'e'+e.seq,detail:e.detail,who:e.who,what:(labels[e.op]||e.op)+(e.task?' #'+e.task:''),at:e.at.replace(' ','T'),body:e.body})),
   ...(d?.plan?.messages??[]).map(m=>({key:'m'+m.seq,detail:undefined,who:m.from,what:m.kind+' → '+m.to+' · '+m.task,at:m.at||'',body:m.body}))
 ].sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0)
 return <Stack gap="sm">
 <Row justify="between" wrap><Heading>圆桌</Heading><Row gap="xs">
   <Badge tone={d?.online?'success':'neutral'}>{d?.online?'在线':'离线'}</Badge>
   <Button variant="ghost" disabled={lock} onPress={()=>send()}>刷新</Button>
 </Row></Row>
 <Button icon="expand" disabled={lock} onPress={async()=>{try{await plugin.request('studio',{room:read(name)})}catch(e){set(err,String(e))}}}>打开圆桌主页面</Button>
 <Box border radius="md" padding="sm" gap="xs">
   <Row justify="between" wrap>
    <Text weight="semibold">{project?.name||'无项目 · 自由讨论'}</Text>
    <Button icon="folder" disabled={lock} onPress={()=>picker?set(choosing,false):choose('list')}>{picker?'收起':'切换项目'}</Button>
   </Row>
   <Text muted size="xs">{project?.path||'房间 · '+read(name)}</Text>
   {project&&<Stack gap="xs">
    {/^(?:[A-Za-z]:)?[\\/]$/.test(project.path)?<Text>不支持系统根目录</Text>:d?.online&&!d.projectRead?<Text>请在成员页停止所有房间并重启新版后台。</Text>:<Stack gap="xs">
     <Row wrap gap="xs">
      <Button disabled={lock||active||mode==='read'} onPress={()=>select('read')}>{mode==='read'?'✓ 只读':'只读'}</Button>
      <Button disabled={lock||active||mode==='workspace'} onPress={()=>select('workspace')}>{mode==='workspace'?'✓ 工作区读写':'工作区读写'}</Button>
      <Button disabled={lock||active||mode==='full'} onPress={()=>set(confirmFull,true)}>{mode==='full'?'✓ 完全访问':'完全访问'}</Button>
     </Row>
     <Text muted size="xs">{mode==='read'?'只读。切换为工作区读写后，原生 CLI 可直接修改项目并运行沙箱命令。':mode==='workspace'?'原生 CLI 可直接修改项目。agy 自动运行沙箱内命令。文本接口仍需应用编辑。':'原生 CLI 可直接读写项目外文件。文本接口仍需应用编辑。'}</Text>
     {read(confirmFull)&&<Stack gap="xs">
      <Text>本房间所有成员都能读取并向模型发送项目外文件。原生 CLI 可直接写入项目外文件，Codex 将解除命令沙箱，可能访问网络。仅在可信环境开启。切换权限将清空待应用编辑。后台重启恢复只读。</Text>
      <Row wrap><Button disabled={lock||active} onPress={()=>select('full')}>确认完全访问</Button><Button onPress={()=>set(confirmFull,false)}>取消开启</Button></Row>
     </Stack>}
     {d?.edits?.map(e=><Stack key={e.id} gap="xs">
      <Text weight="semibold">{e.who+' · '+e.path}</Text>
      <Text>{e.before?'原文 '+e.before:'新建文件'}</Text>
      <Text>{'替换为 '+e.after}</Text>
      <Row wrap>
       <Button disabled={lock||active} onPress={()=>send('read',0,'','apply-edit',undefined,undefined,e.id)}>应用编辑</Button>
       <Button disabled={lock||active} onPress={()=>send('read',0,'','reject-edit',undefined,undefined,e.id)}>放弃编辑</Button>
      </Row>
     </Stack>)}
    </Stack>}
   </Stack>}
   {picker&&<Stack gap="sm">
      <Text muted size="xs">原生 CLI 会在项目中运行，可能加载项目配置。只打开可信目录。私密资料请使用无项目讨论。</Text>
    <Button disabled={lock} onPress={()=>choose('none')}>无项目讨论</Button>
    {menu.current&&<Button disabled={lock} onPress={()=>choose('open',menu.current)}>使用当前工作区 · {menu.current}</Button>}
    {!!menu.paths.length&&<Box maxHeight={160} scroll="y" gap="xs">
      <Text muted size="xs">最近目录与 Orca 工作区</Text>
      {menu.paths.filter(v=>v!==menu.current).map(v=><Button key={v} variant="ghost" disabled={lock} onPress={()=>choose('open',v)}>{v}</Button>)}
    </Box>}
    {!menu.available&&<Text muted size="xs">未读取到 Orca 工作区，可直接输入本地目录。</Text>}
    <Input label="项目目录" placeholder="~/github_repos/my-project" value={read(path)} onChange={v=>set(path,v)}/>
    <Row wrap><Button disabled={lock} onPress={()=>choose('browse')}>浏览…</Button>
    <Button disabled={lock||!read(path).trim()} onPress={()=>choose('open',read(path))}>打开目录</Button>
    <Button disabled={lock||!read(path).trim()} onPress={()=>choose('folder',read(path))}>新建空目录</Button>
    <Button disabled={lock||!read(path).trim()} onPress={()=>choose('create',read(path))}>新建 Git 项目</Button></Row>
    <Text size="xs" muted>新建 Git 项目会提交空的初始版本。切换项目保留各自的讨论和成员，后台任务继续运行。</Text>
    <Row wrap><Input label="按房间名进入" value={read(roomInput)} onChange={v=>set(roomInput,v)}/>
    <Button disabled={lock||!read(roomInput).trim()} onPress={()=>choose('room')}>进入房间</Button></Row>
   </Stack>}
 </Box>
 {d?.oldReplyLimit&&<Text tone="danger">旧后台仍限制长回复。请在成员页停止所有房间，再启动新版后台。</Text>}
 {read(err)&&<Text tone="danger">{read(err)}</Text>}
 {ready&&d&&<Stack gap="sm">
 <Row gap="xs" wrap>{['讨论','任务','计划','成员'].map(v=><Button key={v} size="sm" variant={v===tab?'solid':'ghost'} tone={v===tab?'accent':'neutral'} onPress={()=>tabTo(v)}>{v}</Button>)}</Row>
 {active&&<Row wrap justify="between"><Badge tone="accent">{executing?'执行计划 · v'+d.plan?.version:'独立研究 · '+labels[study?.phase||'']}</Badge>
 <Button variant="ghost" onPress={()=>set(page,executing?'计划':'讨论')}>{executing?'执行详情':'研究详情'}</Button></Row>}
 {tab==='讨论'&&<Stack gap="sm">
  <Row justify="between" wrap>
    <Text weight="medium">讨论记录</Text>
    <Button variant="ghost" onPress={()=>tabTo('成员')}>{count?count+' 位成员已启用':'添加成员'}</Button>
  </Row>
  <Box maxHeight={330} scroll="y" gap="sm">
    {!feed.length&&<Card title="从一个想法开始" description="在下方发言或发布任务。启用成员后，他们就能参与讨论。"/>}
    {feed.slice(0,read(more)?60:8).map(m=><Box key={m.key} background={m.who===USER?'accent':'muted'} radius="md" padding="sm" gap="xs">
      <Row wrap justify="between"><Text weight="semibold">{m.who===USER?'我':m.who}</Text><Text muted size="xs">{m.what} · {m.at.slice(11,16)} UTC</Text></Row>
      {!!m.body&&message(m.body,m.detail)}
    </Box>)}
    {feed.length>8&&<Button variant="ghost" onPress={()=>set(more,!read(more))}>{read(more)?'收起记录':'查看更多讨论'}</Button>}
  </Box>
 </Stack>}
 {tab==='讨论'&&<Stack> {study&&!executing&&<Stack gap="xs">
   <Row justify="between"><Heading>独立研究</Heading><Badge tone="accent">{labels[study.phase]}</Badge></Row>
   <Text>{study.question}</Text>
   {study.calls!==undefined&&<Text size="xs" muted>{active?study.submitted+' / '+study.total+' 已交 · ':''}{study.elapsed} 秒 · {study.calls} 次调度 · {study.budget} KiB</Text>}
   {study.status.map(s=><Row key={s.who} wrap justify="between">
     <Text>{s.label} {s.who} · {s.state}{s.retryIn?' '+s.retryIn+'秒':''}{s.reason?' · '+s.reason:''}</Text>
     {s.state==='需重试'&&<Button disabled={lock||!d.online} onPress={()=>send('read',0,s.who,'retry-research')}>重试</Button>}
   </Row>)}
   <Row wrap>{study.revealed.map(phase=><Button key={phase} variant="ghost" onPress={()=>openReport(study.round,phase)}>{labels[phase]}</Button>)}</Row>
   {opened?.round===study.round&&opened.documents.map(doc=><Stack key={doc.who}><Text weight="semibold">{doc.label} · {doc.who}</Text><Text>{doc.body}</Text></Stack>)}
   {active&&<Button disabled={lock||!d.online} onPress={()=>send('read',0,'','cancel-research')}>取消本轮并丢弃未公开稿件</Button>}
 </Stack>}
</Stack>}
 {tab!=='成员'&&tab!=='计划'&&<Stack> {!active&&<Stack gap="xs">
 <Textarea label="想法、任务或审查意见" rows={3} value={read(draft)} onChange={v=>set(draft,v)} maxLength={4000}/>
 <Row wrap><Button variant="solid" tone="accent" disabled={blank||lock} onPress={()=>send('say')}>发言</Button><Button disabled={blank||lock} onPress={()=>send('task')}>发布任务</Button></Row>
 {tab==='讨论'&&count>=2&&<Text size="xs" muted>独立研究仅发送题目。全部交卷后互审，有分歧时再复核一次。预计 {2*count+1}–{3*count+1} 次调用，至少两人。</Text>}
 {tab==='讨论'&&count>=2&&<Button disabled={!d.online||count<2||blank||lock} onPress={()=>send('read',0,'','research')}>发起独立研究 · {count} 人</Button>}
 </Stack>}
</Stack>}
 {tab==='任务'&&<Stack> <Stack gap="xs">
 <Heading>任务 · {d.tasks.length}</Heading>
 {d.tasks.map(t=><Stack key={String(t.id)} gap="xs">
 <Row wrap><Badge tone="accent">{t.state==='review'?'待复核':labels[t.state]}</Badge><Text>#{t.id} {t.owner||''}</Text></Row>
 {message(t.title,t.titleDetail)}{t.result&&message(t.result,t.resultDetail)}
 <Row wrap>{!active&&(t.state==='open'?['claim']:t.state==='working'&&t.owner===USER?['submit','release']:t.state==='review'&&t.owner!==USER?['approve','reject']:[]).map(op=><Button key={op} disabled={lock||(blank&&['submit','reject'].includes(op))} onPress={()=>send(op,t.id)}>{labels[op]}</Button>)}</Row>
 </Stack>)}
 </Stack>
</Stack>}
 {tab==='成员'&&!active&&teamPanel(d,lock,(json,teamMode)=>send('read',0,'','team-import',undefined,{json,teamMode}))}
 {tab==='成员'&&members(d,lock,active,(who,action,cfg)=>send('read',0,who,action,cfg))}
 {tab==='计划'&&<Stack gap="sm">
   {!d.project&&!d.plan?<Card title="当前没有项目目录" description="讨论、研究和任务不需要目录。要执行代码计划，请先打开或新建 Git 项目。"/>:
   !active||executing?<Stack gap="sm">
    {!active&&<Textarea label="计划目标" rows={3} value={read(draft)} onChange={v=>set(draft,v)} maxLength={4000}/>}
    {!active&&(!d.online||count<2)&&<Button onPress={()=>tabTo('成员')}>配置后台与执行成员</Button>}
    {planPanel(d,lock,async a=>{await send('read',0,'',a)})}
   </Stack>:<Text>独立研究结束后可生成计划。</Text>}
 </Stack>}
 </Stack>}
 </Stack>
}
