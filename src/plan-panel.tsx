import {roleNames} from './profiles.mjs'
import {effortLabel} from './effort.mjs'
import {atom,Badge,Button,Heading,read,Row,set,Stack,Text,Textarea} from 'orca'
import type {Room} from './protocol'
const test=atom('node'),json=atom(''),opened=atom(false),editing=atom(false)
const labels:Record<string,string>={consulting:'咨询中',waiting:'上游受阻',draft:'待批准',planning:'拆分中',running:'执行中',blocked:'受阻',cancelled:'已停止',done:'已交付',pending:'待依赖',claimed:'已领取',working:'实现中',testing:'测试中',review:'审查中',approved:'已通过',integrated:'已集成'}
export function resetPlan(){set(json,'');set(opened,false);set(editing,false);set(test,'node')}
export function fields(d:Room|null,action:string,goal:string){
 return {version:d?.plan?.version??0,hash:d?.plan?.hash??'',repo:d?.project?.path??d?.plan?.spec?.repo??'',test:read(test),json:action==='plan-draft'?read(json):'',goal:action==='plan-generate'?goal:''}
}
export function planPanel(d:Room,lock:boolean,command:(action:string)=>Promise<void>){
 const x=d.plan,s=x?.spec,busy=x?.status==='running'||x?.status==='planning'
 const form=read(editing)||!x||!s
 const edit=(proposal?:unknown)=>{
   if(s){set(json,JSON.stringify(proposal??s.plan,null,2));set(test,s.command[0]==='python3'?'python':s.command[0]==='npm'?'npm':'node')}
   set(editing,true)
 }
 const go=(a:string)=>{set(editing,false);set(opened,true);return command(a)}
 return <Stack gap="xs">
  <Row justify="between" wrap>
   <Heading>执行计划{x?' · v'+x.version:''}</Heading>
   {x&&<Badge tone="accent">{labels[x.status]}</Badge>}
   {!busy&&<Button variant="ghost" onPress={()=>set(opened,!read(opened))}>{read(opened)?'收起计划':x?'查看计划':'创建计划'}</Button>}
  </Row>
  {(read(opened)||busy)&&<Stack gap="xs">
   {x?.error&&<Text>{x.error}</Text>}
   {form&&!busy&&<Stack gap="xs">
    <Text>{d.project?.path||s?.repo} · 执行需要干净的 Git 仓库和可运行的测试</Text>
    <Row wrap>{['node','python','npm'].map(k=><Button key={k} disabled={read(test)===k} onPress={()=>set(test,k)}>{k}</Button>)}</Row>
    <Text size="xs" muted>根据上方输入框的目标与最新研究结论生成草案，或直接粘贴计划。生成时可按需查阅当前项目。</Text>
    <Button disabled={lock||!d.online||!(d.project?.path||s?.repo)} onPress={()=>go('plan-generate')}>生成草案</Button>
    <Textarea label="计划 JSON" rows={10} value={read(json)} onChange={v=>set(json,v)}/>
    <Button disabled={lock||!d.online||!(d.project?.path||s?.repo)||!read(json)} onPress={()=>go('plan-draft')}>校验并保存为新版本</Button>
   </Stack>}
   {s&&!form&&<Stack gap="xs">
    <Text weight="semibold">{s.plan.goal}</Text>
    <Text>{s.plan.constraints||'无附加约束'}</Text>
    <Text>{s.repo} · {s.base.slice(0,12)}</Text>
    <Text>{s.command.join(' ')} · {s.plan.coordinator||'自主领取'}</Text>
    {s.people.map(p=><Text key={p.who} size="xs">{p.who} · {p.runtime}{p.port?' :'+p.port:''} · {p.model||'默认模型'} · {effortLabel(p.effort)} · {roleNames[p.role as keyof typeof roleNames]||p.role} {p.session||''}</Text>)}
    {x?.proposals?.map(p=><Stack key={'proposal'+p.id} gap="xs">
      <Text weight="semibold">待修订 · {p.task} · {p.from}</Text>
      <Text>{p.reason}</Text>
      {p.issue&&<Text>{p.issue}</Text>}
      {!!p.plan&&<Button disabled={busy||lock} onPress={()=>edit(p.plan)}>载入修订草案</Button>}
    </Stack>)}
    {!!x?.messages?.length&&<Text weight="semibold">执行交流 · 最近 10 条</Text>}
    {x?.messages?.slice(-10).map(m=><Text key={'msg'+m.seq} size="xs">{m.task} · {m.from} → {m.to} · {m.kind}　{m.body}</Text>)}
    {(x?.tasks??s.plan.tasks).map(t=>{
      const r=x?.tasks?.find(a=>a.id===t.id)
      return <Stack key={t.id} gap="xs">
       <Text weight="semibold">{t.id} · {t.title}{r?.parent?' · 拆自 '+r.parent:''}</Text>
       <Text>{t.owner||'待认领'} · 依赖 {t.deps.join(', ')||'无'}</Text>
       <Text>读入 {t.inputs.join(', ')||'无'} · 读写 {t.files.join(', ')}</Text>
       <Text>验收 · {t.acceptance}</Text>
       {r&&<Text>{labels[r.state]} · {r.worker||''} {r.reviewer?'→ '+r.reviewer:''} {r.commit?.slice(0,10)||''}</Text>}
       {r?.review&&<Text>{r.review}</Text>}
       {r?.error&&<Text>{r.error}</Text>}
      </Stack>
    })}
    {x?.dir&&<Text>运行目录 · {x.dir}</Text>}
    {x?.patch&&<Text>交付补丁 · {x.patch}</Text>}
    {x?.status==='draft'&&<Stack gap="xs">
      <Text>批准后将向对应模型发送所列源码、改动和测试日志。成员可在批准范围内拆分任务、调整依赖并相互咨询，共享模块信息和消息，可能增加调用量。测试会以你的本机权限运行新代码，可访问本机和网络。仅在可信环境执行。系统不会自动推送或合并至原仓库。</Text>
      {d.permission==='read'&&<Text>只读模式可生成计划，执行前请切换到工作区读写。</Text>}
      <Button disabled={lock||!d.online||d.permission==='read'} onPress={()=>go('plan-approve')}>{'批准并执行 v'+x.version}</Button>
    </Stack>}
    {!busy&&<Button onPress={()=>edit()}>修订计划</Button>}
   </Stack>}
   {busy&&<Button disabled={lock||!d.online} onPress={()=>go('plan-stop')}>停止执行</Button>}
  </Stack>}
 </Stack>
}
