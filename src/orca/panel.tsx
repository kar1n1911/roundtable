// The sidebar only observes the room the main page shows. Every action, from discussion and
// research to permissions, plans and members, lives on the main page (src/orca/studio.ts).
import {atom,Badge,Box,Button,Heading,plugin,read,Row,set,Stack,Text,type PanelContext} from 'orca'
import type {Room} from './protocol'
import {USER} from '../identity.mjs'
import {dayText,LOCALE_KEY,say,setLocale,tr,words} from './prefs'

const name=atom('project','main',{persist:'plugin'}),data=atom<Room|null>(null),err=atom(''),busy=atom(false)
// The main page saves the language. Chinese until the user chooses one there.
const locale=atom<string>(LOCALE_KEY,'zh',{persist:'storage'})
// Templates saved before 1.3 lived in panel-only state. Move them to the plugin's storage,
// which the main page reads.
const legacyTemplates=atom<{name:string,json:string}[]>('team-presets-v1',[],{persist:'plugin'})
const sharedTemplates=atom<{name:string,json:string}[]>('team-templates',[],{persist:'storage'})
function migrateTemplates(){
 const old=read(legacyTemplates)
 if(!old.length)return
 const shared=read(sharedTemplates),names=new Set(shared.map(t=>t.name))
 set(sharedTemplates,[...shared,...old.filter(t=>!names.has(t.name))])
 set(legacyTemplates,[])
}
const phases:Record<string,string>=words({answer:'独立作答',review:'交叉审查',verify:'分歧复核',summary:'综合结论',done:'已完成',cancelled:'已取消'})
const plans:Record<string,string>=words({draft:'待批准',planning:'拆分中',running:'执行中',blocked:'受阻',cancelled:'已停止',done:'已交付'})
const ops:Record<string,string>=words({say:'发言',task:'新任务',claim:'领取',release:'退回',submit:'提交',approve:'通过',reject:'需修改',close:'关闭',question:'研究题目',answer:'独立作答',review:'交叉审查',verify:'分歧复核',summary:'综合结论'})
const access:Record<string,string>=words({read:'只读',workspace:'工作区读写',full:'完全访问'})
const short=(v:string,n:number)=>v.length>n?v.slice(0,n)+'…':v
// This and quotaNotice are also run on their own, so the translation is passed in.
function quotaTime(until:string,day=(d:Date)=>(d.getMonth()+1)+'月'+d.getDate()+'日'){
 const d=new Date(until)
 if(Number.isNaN(d.getTime()))return until
 const now=new Date(),hm=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')
 return d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()&&d.getDate()===now.getDate()?hm:day(d)+' '+hm
}

// Events are stored in UTC without a zone.
function localTime(at:string){
 const d=new Date(at.replace(' ','T')+'Z')
 return Number.isNaN(d.getTime())?at:quotaTime(d.toISOString(),dayText)
}

async function refresh(room=read(name)){
 if(read(busy))return
 set(busy,true)
 try{
   const next=await plugin.request('room',{room,op:'read'})
   if(room===read(name)){set(data,next);set(err,'')}
 }catch(e){set(err,String(e))}finally{set(busy,false)}
}
async function follow(room:string){
 if(!room||room===read(name))return
 set(name,room);set(data,null);set(err,'')
 await refresh(room)
}
async function openStudio(){
 try{await plugin.request('studio',{room:read(name)})}catch(e){set(err,String(e))}
}
export function setup(ctx:PanelContext){
 migrateTemplates()
 // The main page reports the room it shows; follow it so both describe the same room.
 ctx.subscriptions.push(plugin.on('studio.panel',({room})=>follow(room)))
 ctx.subscriptions.push(plugin.on('studio.open',({room})=>follow(room)))
 void plugin.request('studio-list',{}).then(x=>x.current?follow(x.current):refresh()).catch(()=>refresh())
 const timer=setInterval(()=>void refresh(),4000)
 ctx.subscriptions.push({dispose:()=>clearInterval(timer)})
}

function alerts(d:Room){
 const items:string[]=[]
 if(d.edits?.length)items.push(tr('{0} 项编辑待审批',d.edits.length))
 const reviews=d.tasks.filter(t=>t.state==='review'&&t.owner!==USER).length
 if(reviews)items.push(tr('{0} 项任务待你复核',reviews))
 if(d.plan?.status==='draft')items.push(tr('计划 v{0} 待批准',d.plan.version))
 if(d.plan?.status==='blocked'&&d.plan.tasks?.some(t=>t.decide===true))items.push(tr('计划 v{0} 待你决定',d.plan.version))
 if(d.study?.status.some(s=>s.state==='需重试'))items.push(tr('研究有成员需要重试'))
 if(d.legacyService)items.push(tr('后台版本不匹配，请在主页面「成员」停止所有房间后重新启动'))
 if(d.oldReplyLimit)items.push(tr('旧后台仍限制长回复，请重启新版后台'))
 return items
}

function quotaNotice(plan:Room['plan'],show=(until:string)=>'等待额度至 '+quotaTime(until)){
 const quota=plan?.status==='running'?(plan.quota??plan.tasks?.find(t=>t.quota)?.quota):undefined
 return quota?show(quota.until):''
}

export default function Panel(){
 setLocale(read(locale))
 const d=read(data),room=read(name)
 const project=d?.project,peers=d?.peers??[]
 const enabled=peers.filter(p=>!p.paused).length
 const open=d?.tasks.filter(t=>t.state!=='done').length??0
 const study=d?.study,running=!!study&&!['done','cancelled'].includes(study.phase)
 const plan=d?.plan,progress=plan?.tasks?tr('{0} / {1} 项已集成',plan.tasks.filter(t=>t.state==='integrated').length,plan.tasks.filter(t=>t.state!=='replaced').length):''
 const quota=quotaNotice(plan,until=>tr('等待额度至 {0}',quotaTime(until,dayText)))
 const notices=d?alerts(d):[]
 const feed=[...(d?.events??[])].reverse().slice(0,6)
 return <Stack gap="sm">
  <Row justify="between" wrap><Heading>{tr('圆桌')}</Heading><Row gap="xs">
   <Badge tone={d?.online?'success':'neutral'}>{d?.online?tr('在线'):d||read(err)?tr('离线'):tr('读取中')}</Badge>
   <Button variant="ghost" disabled={read(busy)} onPress={()=>refresh()}>{tr('刷新')}</Button>
  </Row></Row>
  <Button variant="solid" tone="accent" icon="expand" onPress={openStudio}>{tr('打开圆桌主页面')}</Button>
  <Text size="xs" muted>{tr('侧栏只显示状态。讨论、研究、任务、计划、成员和权限都在主页面操作。')}</Text>
  {!!read(err)&&<Text tone="danger">{say(read(err))}</Text>}
  {d&&<Box border radius="md" padding="sm" gap="xs">
   <Text weight="semibold">{project?.name||tr('无项目 · 自由讨论')}</Text>
   <Text muted size="xs">{project?.path||tr('房间 · {0}',room)}</Text>
   {project&&<Text size="xs">{tr('权限 · {0}',(access[d.permission??'read']??tr('只读')))}</Text>}
   <Text size="xs">{tr('成员 {0} / {1} 已启用 · {2} 项任务未完成',enabled,peers.length,open)}</Text>
  </Box>}
  {notices.map(n=><Text key={n} tone="warning">{n}</Text>)}
  {study&&<Box border radius="md" padding="sm" gap="xs">
   <Row justify="between" wrap><Text weight="semibold">{tr('独立研究')}</Text><Badge tone={running?'accent':'neutral'}>{phases[study.phase]||study.phase}</Badge></Row>
   <Text>{short(study.question,120)}</Text>
   {running&&study.total!==undefined&&<Text size="xs" muted>{tr('{0} / {1} 已交{2}{3}',study.submitted,study.total,(study.elapsed!==undefined?tr(' · {0} 秒',study.elapsed):''),(study.calls!==undefined?tr(' · {0} 次调度',study.calls):''))}</Text>}
   {running&&study.status.map(s=><Text key={s.who} size="xs">{s.label+' '+s.who+' · '+say(s.state)+(s.reason?' · '+say(s.reason):'')}</Text>)}
  </Box>}
  {plan&&<Box border radius="md" padding="sm" gap="xs">
   <Row justify="between" wrap><Text weight="semibold">{tr('计划 v{0}',plan.version)}</Text><Badge tone={['running','planning'].includes(plan.status)?'accent':'neutral'}>{plans[plan.status]||plan.status}</Badge></Row>
   {!!plan.spec?.plan.goal&&<Text>{short(plan.spec.plan.goal,120)}</Text>}
   {!!progress&&<Text size="xs" muted>{progress}</Text>}
   {!!quota&&<Text size="xs" tone="warning">{quota}</Text>}
   {!!plan.error&&<Text tone="warning">{say(plan.error)}</Text>}
  </Box>}
  {d&&<Stack gap="xs">
   <Text weight="medium">{tr('最近动态')}</Text>
   {!feed.length&&<Text size="xs" muted>{tr('还没有讨论。')}</Text>}
   {feed.map(e=><Box key={'e'+e.seq} background={e.who===USER?'accent':'muted'} radius="md" padding="sm" gap="xs">
    <Row wrap justify="between"><Text weight="semibold">{e.who===USER?tr('我'):e.who}</Text><Text muted size="xs">{(ops[e.op]||e.op)+(e.task?' #'+e.task:'')+' · '+localTime(e.at)}</Text></Row>
    {!!e.body&&<Text>{short(e.body,160)}</Text>}
   </Box>)}
  </Stack>}
 </Stack>
}
