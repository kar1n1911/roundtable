import {atom,Badge,Box,Button,Heading,Input,plugin,read,Row,Select,set,Stack,Text,Textarea} from 'orca'
import {exportTeam,parseTeam,presets,preview} from './templates.mjs'
import {roleNames,roles} from './profiles.mjs'
import {effortLabel} from './effort.mjs'
import type {Room} from './protocol'
const saved=atom<{name:string,json:string}[]>('team-presets-v1',[],{persist:'plugin'})
const opened=atom(false),editor=atom(false),text=atom(''),selected=atom('preset-0'),mode=atom('paused')
const title=atom(''),notice=atom(''),pending=atom(false),uniform=atom('')
const editingSeat=atom(''),seatModel=atom(''),seatPort=atom(''),seatError=atom('')
let revision=0
export function resetTeams(){
 revision++;set(opened,false);set(pending,false);set(mode,'paused');set(text,'');set(notice,'')
}
function fill(value:string,choice='custom'){
 set(editingSeat,'');set(title,JSON.parse(value).name);set(text,value);set(selected,choice);set(editor,false)
 set(uniform,'');set(notice,'');set(mode,'paused')
}
function stringify(x:unknown){return JSON.stringify(x,null,2)}
async function file(action:string){
 const ticket=++revision
 set(pending,true);set(notice,'')
 try{
   const result=await plugin.request('team-file',{action,json:action==='save'?stringify(parseTeam(read(text))):''},{timeoutMs:115000})
   if(ticket!==revision)return
   if(result.json)fill(result.json)
   if(result.path)set(notice,'已保存到 '+result.path)
 }catch(e){if(ticket===revision)set(notice,String(e))}
 finally{if(ticket===revision)set(pending,false)}
}
export function teamPanel(d:Room,lock:boolean,apply:(json:string,mode:string)=>Promise<boolean>){
 const peers=d.peers??[],templates=read(saved),busy=lock||read(pending)
 const options=[...presets.map((t,i)=>({label:t.name,value:'preset-'+i})),...templates.map((t,i)=>({label:'我的 · '+t.name,value:'saved-'+i})),{label:'自定义 JSON',value:'custom'}]
 function pick(choice:string){
   if(choice==='custom'){set(selected,choice);set(editor,true);return}
   const [kind,i]=choice.split('-')
   fill(kind==='saved'?templates[Number(i)].json:stringify(presets[Number(i)]),choice)
 }
 let team=null,problem=''
 if(read(opened))try{team=parseTeam(read(text))}catch(e){problem=(e as Error).message}
 const rows=team?preview(team,peers,d.former??[]):[]
 const conflict=rows.some(m=>m.status==='重名冲突')
 const others=peers.filter(p=>!p.paused&&!rows.some(m=>m.who===p.who))
 const same=rows.length>0&&rows.every(m=>m.provider===rows[0].provider)
 function capture(activeOnly=false){
   const source=peers.filter(p=>(!activeOnly||!p.paused)&&p.runtime!=='orca-chat')
   if(!source.length){set(notice,'没有可提取的独立模型成员。Orca 原生会话需在目标房间单独绑定。');return}
   try{
     fill(stringify(exportTeam(source,'我的团队')))
     if(peers.some(p=>p.runtime==='orca-chat'))set(notice,'已跳过 Orca 原生会话，请在目标房间单独绑定。')
   }
   catch(e){set(notice,(e as Error).message)}
 }
 function save(){
   const value=parseTeam(read(text))
   if(templates.some(t=>t.name===value.name)){set(notice,'已有同名模板，请先改名');return}
   set(saved,[...templates,{name:value.name,json:stringify(value)}])
   set(selected,'saved-'+templates.length);set(notice,'已保存，可跨项目选用')
 }
 async function submit(){
   const teamMode=read(mode)
   set(notice,'')
   if(await apply(stringify(parseTeam(read(text))),teamMode))set(notice,teamMode==='paused'?'已导入。新增成员保持暂停。':'已应用团队，请在成员列表查看运行状态。')
 }
 return <Stack gap="xs">
  <Button disabled={busy} onPress={()=>{if(!read(text))pick('preset-0');set(opened,!read(opened))}}>{read(opened)?'收起团队配置':'团队预设与导入'}</Button>
  {read(opened)&&<Box border padding="sm" radius="md" gap="sm">
   <Select label="团队模板" value={read(selected)} options={options} disabled={busy} onChange={pick}/>
   <Row wrap gap="xs">
    <Button disabled={busy} onPress={()=>file('open')}>导入 JSON 文件</Button>
    <Button disabled={busy||!peers.length} onPress={()=>capture()}>提取当前团队</Button>
    {peers.some(p=>p.paused)&&<Button disabled={busy} onPress={()=>capture(true)}>仅提取启用成员</Button>}
    <Button variant="ghost" disabled={busy} onPress={()=>set(editor,!read(editor))}>{read(editor)?'收起 JSON':'粘贴或编辑 JSON'}</Button>
   </Row>
   {read(editor)&&<Textarea label="团队 JSON" rows={8} maxLength={60000} value={read(text)} onChange={v=>{set(editingSeat,'');set(text,v);try{set(title,parseTeam(v).name)}catch{}set(selected,'custom');set(notice,'');set(mode,'paused')}}/>}
   {!!problem&&<Text tone="warning">{problem} · 请展开 JSON 编辑</Text>}
   {team&&<Stack gap="sm">
    <Input label="团队名称" value={read(title)} maxLength={60} disabled={busy} onChange={name=>{set(title,name);if(name.trim())set(text,stringify({...team,name}));set(selected,'custom');set(notice,'')}}/>
    {!read(title).trim()&&<Text tone="warning">请填写团队名称</Text>}
    {!!same&&<Row wrap>
     <Input label="统一模型 ID" placeholder="可选，留空保留预设" disabled={busy} value={read(uniform)} onChange={v=>set(uniform,v)}/>
     <Button disabled={busy||!read(uniform).trim()} onPress={()=>{fill(stringify({...team,members:team.members.map(m=>({...m,model:read(uniform).trim()}))}));set(editor,false)}}>应用到全员</Button>
    </Row>}
    <Heading>团队预览 · {rows.length} 人</Heading>
    {rows.length===7&&<Text size="xs" muted>仅这七人参加独立研究时，预计调用 15–22 次，不含失败重试。所有岗位共用各自入口的账号额度。</Text>}
    {rows.some(m=>m.provider==='local')&&<Text size="xs" tone="warning">请核对本机模型 ID 和端口。没有本机服务可选「7 人 · 联合研发 · 纯云端」。</Text>}
    {rows.map(m=><Box key={m.who} background="muted" padding="xs" radius="sm">
     <Row wrap justify="between"><Text weight="semibold">{m.who}</Text><Badge tone={m.status==='重名冲突'?'warning':'neutral'}>{m.status}</Badge></Row>
     <Text size="xs">{m.provider}{m.port?' · '+m.port:''} · {m.model||'默认模型'} · {roleNames[m.role as keyof typeof roleNames]} · {effortLabel(m.effort)}</Text>
     <Button variant="ghost" size="sm" disabled={busy} onPress={()=>{set(editingSeat,read(editingSeat)===m.who?'':m.who);set(seatModel,m.model);set(seatPort,String(m.port||''));set(seatError,'')}}>{read(editingSeat)===m.who?'收起':'配置 · '+m.who}</Button>
     {read(editingSeat)===m.who&&<Stack gap="xs">
      <Text size="xs">{roles[m.role as keyof typeof roles]}</Text>
      <Input label="岗位模型 ID" placeholder="留空使用入口默认模型" value={read(seatModel)} onChange={v=>set(seatModel,v)}/>
      {m.provider==='local'&&<Input label="本机服务端口" value={read(seatPort)} onChange={v=>set(seatPort,v)}/>}
      {!!read(seatError)&&<Text tone="warning">{read(seatError)}</Text>}
      <Button disabled={busy} onPress={()=>{
        try{
          const next=parseTeam(read(text))
          const seat=next.members.find(x=>x.who===m.who)
          if(!seat)throw Error('成员配置已变化，请刷新')
          seat.model=read(seatModel).trim()
          if(seat.provider==='local')seat.port=read(seatPort)
          fill(stringify(parseTeam(stringify(next))))
        }catch(e){set(seatError,(e as Error).message)}
      }}>更新预览</Button>
     </Stack>}
    </Box>)}
    <Text muted size="xs">仅导入成员配置。超出高档的思考等级会重置为自动。恢复历史身份会沿用旧笔记与任务。</Text>
    <Row wrap gap="xs">
     <Button disabled={busy||!read(title).trim()} onPress={save}>保存为我的模板</Button>
     <Button disabled={busy||!read(title).trim()} onPress={()=>file('save')}>导出 JSON</Button>
     {read(selected).startsWith('saved-')&&<Button variant="ghost" disabled={busy} onPress={()=>{set(saved,templates.filter((_,i)=>'saved-'+i!==read(selected)));set(selected,'custom');set(notice,'已移出模板列表，仍可重新保存')}}>移出模板</Button>}
    </Row>
    {conflict&&<Text tone="warning">请在 JSON 中修改冲突的成员名，现有配置不会被覆盖。</Text>}
    <Select label="导入方式" value={read(mode)} disabled={busy} options={[{value:'paused',label:'仅添加缺少的成员，保持暂停'},{value:'start',label:'启用这支团队，保留其他成员'},{value:'only',label:'仅启用这支团队，暂停其他成员'}]} onChange={v=>set(mode,v)}/>
    {read(mode)==='only'&&!!others.length&&<Text tone="warning">将暂停 {others.map(p=>p.who).join('、')}</Text>}
    {read(mode)!=='paused'&&<Text size="xs" tone="warning">启用将向对应服务发送本房间近期讨论和任务，可能消耗额度。请先完成对应入口的登录。</Text>}
    {!d.online&&<Text size="xs">导入将启动后台，其他房间未暂停的成员也可能继续运行。</Text>}
    {d.legacyService&&<Text tone="warning">后台版本不匹配。请等待各房间任务结束，在下方点「停止所有房间」，再点「启动后台」。团队预览会保留。</Text>}
    <Button disabled={busy||!!d.legacyService||conflict||!read(title).trim()} variant="solid" tone="accent" onPress={submit}>{read(mode)==='paused'?'导入并保持暂停':'确认并启用团队'}</Button>
   </Stack>}
   {!!read(notice)&&<Text>{read(notice)}</Text>}
  </Box>}
 </Stack>
}
