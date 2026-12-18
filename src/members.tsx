import {autoLevels,effortLabel,levelsFor} from './effort.mjs'
import {atom,Badge,Box,Button,Heading,Input,plugin,read,Row,Select,set,Stack,Text} from 'orca'
import {seats,roleNames,nextName} from './profiles.mjs'
import type {Room,OAuthState} from './protocol'
type Peer=NonNullable<Room['peers']>[number]
type Form={effort:string,provider:string,model:string,role:string,session:string,port:string,alias:string}
const providers=[
 {value:'chatgpt',label:'OpenAI · ChatGPT OAuth'},
 {value:'codex',label:'OpenAI · Codex CLI'},
 {value:'claude',label:'Anthropic · Claude Code'},
 {value:'gemini',label:'Google · agy / Orca'},
 {value:'local',label:'本机 · OpenAI 兼容接口'}
]
function forNewMember(effort=''){
 return ['xhigh','max','ultra','persistent'].includes(effort)?'auto':effort
}
function initial(provider:string):Form{
 return {provider,effort:'auto',model:'',role:seats.find(s=>s.who===provider)?.role||'researcher',session:'',port:'11434',alias:''}
}
const form=atom(initial('chatgpt')),showNotes=atom(''),confirmClear=atom('')
const models=atom<{ids:string[],source:string,efforts?:Record<string,string[]>}>({ids:[],source:''}),loading=atom(false)
const auth=atom<OAuthState|null>(null)
const checking=atom(false)
let requestId=0
let authRequest=0
export async function syncOAuth(next:OAuthState,fromRoom=false){
 const before=read(auth)
 if(fromRoom&&(!before?.pending||next.pending))return
 authRequest++
 set(checking,false)
 set(auth,next)
 if(read(form).provider!=='chatgpt')return
 if(!next.authorized)resetList()
 if(next.authorized&&!next.pending&&!read(loading)&&
    (!read(models).ids.length||before?.pending))await loadModels()
}
export async function oauth(action:'status'|'login'|'cancel'='status'){
 if(read(checking)&&action!=='cancel')return
 const id=++authRequest
 set(checking,true)
 try{
   const next=await plugin.request('oauth',{action},{timeoutMs:action==='status'?5000:20000})
   if(id===authRequest)await syncOAuth(next)
 }catch{
   if(id===authRequest){
     const old=read(auth)
     set(auth,{authorized:old?.authorized??false,pending:old?.pending??false,notice:'暂时无法连接认证服务，请点击刷新授权状态'})
   }
 }finally{if(id===authRequest)set(checking,false)}
}
export function pollOAuth(){
 if(read(auth)?.pending)void oauth()
}
function resetList(){
 requestId++;set(loading,false);set(models,{ids:[],source:''})
}
export function resetMembers(){
 resetList();set(form,initial('chatgpt'));set(showNotes,'');set(confirmClear,'')
}
async function loadModels(){
 const id=++requestId,{provider,port}=read(form)
 set(loading,true)
 try{
   const result=await plugin.request('models',{provider,port})
   if(id===requestId)set(models,result)
 }catch{
   if(id===requestId)set(models,{ids:[],source:'读取模型列表失败，请重试或手动填写 ID'})
 }finally{if(id===requestId)set(loading,false)}
}
function choices(runtime:string,model:string,levels?:string[],current=''){
 const values=new Set<string>(levelsFor(runtime,model,levels))
 if(current&&current!=='auto')values.add(current)
 const automatic=autoLevels(runtime,model,levels).length||current==='auto'?['auto']:[]
 return [...automatic,'',...values].map(value=>({value:value||'default',label:effortLabel(value)}))
}
export function members(d:Room,lock:boolean,active:boolean,command:(who:string,action:string,config?:Form)=>Promise<boolean>){
 const login=read(auth),needsLogin=read(form).provider==='chatgpt'&&(!login?.authorized||login.pending)
 const peers=d.peers??[],f=read(form),list=read(models)
 const edit=(patch:Partial<Form>)=>set(form,{...read(form),...patch})
 const runtime=seats.find(s=>s.who===f.provider)?.runtime||''
 const specific=list.efforts?.[f.model.trim()]
 const unavailable=f.effort==='auto'&&!f.session&&!autoLevels(runtime,f.model.trim(),specific).length
 const suggested=nextName(f.provider,[...peers,...(d.former??[]).map(who=>({who}))])
 const who=f.alias.trim()||suggested
 const duplicate=peers.some(p=>p.who.toLowerCase()===who.toLowerCase())
 function copy(peer:Peer){
   const provider=peer.provider||seats.find(s=>s.runtime===peer.runtime)?.who||'gemini'
   resetList()
   set(form,{...initial(provider),effort:forNewMember(peer.effort),model:peer.model,role:peer.role,port:String(peer.port||11434)})
   if(provider==='chatgpt')return oauth()
 }
 async function add(){
   if(await command(who,'start',f))edit({alias:'',session:'',effort:f.session?'auto':forNewMember(f.effort)})
 }
 return <Stack gap="sm">
  <Row justify="between" wrap>
   <Heading>成员 · {peers.length}</Heading>
   <Button variant="ghost" disabled={lock} onPress={()=>command('',d.online?'service-stop':'service-start')}>{d.online?'停止所有房间':'启动后台'}</Button>
  </Row>
  {!active&&<Box border padding="sm" radius="md" gap="sm">
   <Text weight="semibold">添加模型</Text>
   <Select label="模型入口" options={providers} value={f.provider} disabled={lock} onChange={v=>{resetList();set(form,initial(v));if(v==='chatgpt')return oauth()}}/>
   {f.provider==='chatgpt'&&<Box background="muted" radius="md" padding="sm" gap="xs">
    <Row wrap justify="between">
     <Badge tone={login?.pending?'accent':login?.authorized?'success':'neutral'}>{login?.pending?(login.notice||'等待浏览器授权'):login?.authorized?(list.ids.length?'已连接 · '+list.ids.length+' 个模型':'已保存授权'):login?'未登录':'检查授权中'}</Badge>
     {login?.pending?<Button onPress={()=>oauth('cancel')}>取消授权流程</Button>:
       <Button disabled={read(checking)} onPress={()=>oauth('login')}>{login?.authorized?'重新授权':'登录 ChatGPT'}</Button>}
    </Row>
    {login?.pending&&!login.notice&&<Text size="xs">请在系统浏览器确认 Roundtable 和账号权限。完成后自动读取模型，3 分钟内有效。</Text>}
    {!login?.pending&&!!login?.notice&&login.notice!=='授权成功'&&<Text size="xs">{login.notice}</Text>}
    <Button size="sm" variant="ghost" disabled={read(checking)} onPress={()=>oauth()}>刷新授权状态</Button>
   </Box>}
   {f.provider==='local'&&<Input label="127.0.0.1 端口" value={f.port} onChange={port=>{resetList();edit({port})}}/>}
   {f.provider==='gemini'&&<Input label="Orca 会话 ID（可选）" placeholder="留空使用 agy，每位成员独立会话" value={f.session} onChange={session=>edit({session,model:'',effort:session.trim()?'':'auto'})}/>}
   {!f.session&&!needsLogin&&<Stack gap="xs">
    <Button disabled={lock||read(loading)} onPress={loadModels}>{read(loading)?'正在读取模型列表…':list.ids.length?'刷新模型列表':list.source?'重试读取模型列表':'读取模型列表'}</Button>
    {!!list.source&&<Text size="xs" muted>{list.source}</Text>}
    {!!list.ids.length&&<Select label="可选模型" options={[{value:'__manual',label:'手动输入或使用默认模型'},...list.ids.map(id=>({value:id,label:id}))]} value={list.ids.includes(f.model)?f.model:'__manual'} onChange={model=>edit({model:model==='__manual'?'':model,effort:'auto'})}/>}
    <Input label="模型 ID" value={f.model} placeholder={f.provider==='local'?'必填，使用本机服务中的模型 ID':'可直接输入，留空使用默认模型'} onChange={model=>edit({model,effort:'auto'})}/>
   </Stack>}
   {f.session?<Text muted size="xs">思考等级由 Orca 原生会话控制</Text>:<Stack gap="xs">
    <Select label="思考等级" value={f.effort||'default'} options={choices(runtime,f.model.trim(),specific,f.effort)} onChange={v=>edit({effort:v==='default'?'':v})}/>
    {unavailable&&<Text tone="warning">此模型没有可自动选择的档位，请手动选择。</Text>}
    {f.effort==='auto'&&<Text size="xs" muted>讨论用低档，执行用中档，规划、研究作答和复核用高档。更高档位仅手动开启。</Text>}
    <Text muted size="xs">{specific?'按所选模型提供的等级显示。':'可用等级取决于实际模型和服务。'}较高等级可能增加等待时间和用量。</Text>
   </Stack>}
   <Select label="成员角色" value={f.role} options={Object.entries(roleNames).map(([value,label])=>({value,label}))} onChange={role=>edit({role})}/>
   <Input label="成员名（可选）" value={f.alias} placeholder={suggested} onChange={alias=>edit({alias})}/>
   {!duplicate&&d.former?.includes(who)&&<Text tone="warning">重新使用此成员名会继承其历史任务和笔记。</Text>}
   {duplicate&&<Text tone="warning">此名称已占用，请换一个名字。</Text>}
   <Text muted size="xs">启动后会向所选服务发送本房间近期讨论和任务。每名成员每轮最多两次调用，同一账号共享额度。</Text>
   <Button variant="solid" tone="accent" disabled={lock||needsLogin||unavailable||duplicate||(f.provider==='local'&&!f.model.trim())} onPress={add}>添加并启动 · {who}</Button>
  </Box>}
  {peers.map(peer=>{
    const who=peer.who
    const change=(action:string)=>command(who,action)
    return <Box key={who} border radius="md" padding="sm" gap="xs">
     <Row wrap justify="between"><Text weight="semibold">{who}</Text><Badge tone={peer.paused?'neutral':'accent'}>{roleNames[peer.role as keyof typeof roleNames]||peer.role}</Badge></Row>
     <Text>{peer.runtime}{peer.port?' :'+peer.port:''} · {peer.model||(peer.runtime==='orca-chat'?'会话指定':'默认模型')}</Text>
     {peer.runtime!=='orca-chat'&&<Text size="xs">思考 · {effortLabel(peer.effort)}{peer.lastEffort?' · 最近讨论 '+effortLabel(peer.lastEffort):''}</Text>}
     {!active&&peer.paused&&peer.runtime!=='orca-chat'&&<Select label={'调整思考等级 · '+who} disabled={lock||!d.online} options={choices(peer.runtime,peer.model,peer.levels,peer.effort)} value={peer.effort||'default'} onChange={v=>command(who,'effort',{...f,effort:v==='default'?'':v})}/>}
     <Text muted size="xs">{peer.state} · 本轮剩余 {peer.credit} 次</Text>
     {!active&&<Row wrap gap="xs">
       <Button disabled={lock} onPress={()=>change(peer.paused?'resume':'pause')}>{peer.paused?'继续':'暂停'}</Button>
       {!peer.paused&&!peer.credit&&<Button disabled={lock} onPress={()=>change('resume')}>追加两次</Button>}
       <Button variant="ghost" disabled={lock} onPress={()=>copy(peer)}>复制配置</Button>
       <Button variant="ghost" disabled={lock} onPress={()=>change('detach')}>解绑</Button>
     </Row>}
     <Button variant="ghost" onPress={()=>{set(showNotes,read(showNotes)===who?'':who);set(confirmClear,'')}}>成员笔记 · {peer.notes?.length??0}</Button>
     {read(showNotes)===who&&<Stack gap="xs">
       {(peer.notes??[]).map(n=><Text key={String(n.at)} size="xs">#{n.seq} · {n.role} · {n.text}</Text>)}
       {!active&&peer.paused&&d.online&&<Button disabled={lock} onPress={()=>{if(read(confirmClear)===who){set(confirmClear,'');return change('forget')}set(confirmClear,who)}}>{read(confirmClear)===who?'确认清空':'清空笔记'}</Button>}
     </Stack>}
    </Box>
  })}
 </Stack>
}
