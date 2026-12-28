// The studio's 成员 page: the backend, each seat, adding a model and importing a team.
// It renders plain DOM through the helpers the studio passes in, like the rest of the studio.
import {normalize,available,label} from '../team/members.mjs'
import {autoLevels,effortLabel,levelsFor} from '../runtime/effort.mjs'
import {seats,roleNames,roles,nextName} from '../team/profiles.mjs'
import {exportTeam,parseTeam,presets,preview} from '../team/templates.mjs'
import {prefs,say,tr,words} from './prefs'
import type {Room,OAuthState} from './protocol'

type Peer=NonNullable<Room['peers']>[number]
type Form={effort:string,provider:string,model:string,role:string,session:string,port:string,alias:string}
type Team={version:number,name:string,members:{who:string,provider:string,model:string,role:string,effort:string,port?:number|string}[]}
type Saved={name:string,json:string}
export type Kit={
 setPref:(key:'locale'|'font'|'scale',value:string)=>unknown
 el:(parent:HTMLElement,tag:string,text?:string,cls?:string)=>HTMLElement
 box:(parent:HTMLElement,cls?:string)=>HTMLElement
 btn:(parent:HTMLElement,title:string,fn:()=>unknown,cls?:string)=>HTMLButtonElement
 confirm:(message:string,fn:()=>unknown)=>void
 command:(action:string,member?:string,extra?:Record<string,unknown>)=>Promise<boolean>
 rerender:()=>void
 note:(text:string)=>void
}

const bridge=window.orca.plugin
const providers=[
 {value:'chatgpt',label:'OpenAI · ChatGPT OAuth'},
 {value:'codex',label:'OpenAI · Codex CLI'},
 {value:'claude',label:'Anthropic · Claude Code'},
 {value:'gemini',label:'Google · agy / Orca'},
 {value:'local',label:'本机 · OpenAI 兼容接口'}
]
// Shared with the sidebar through the plugin's own storage.
const TEMPLATES='team-templates'
const manualOnly=['xhigh','max','ultra','persistent']
const initial=(provider:string):Form=>({provider,effort:'auto',model:'',role:seats.find(s=>s.who===provider)?.role||'researcher',session:'',port:'11434',alias:''})
const forNewMember=(effort='')=>manualOnly.includes(effort)?'auto':effort
const stringify=(x:unknown)=>JSON.stringify(x,null,2)

let form=initial('chatgpt')
let models:{ids:string[],source:string,efforts?:Record<string,string[]>}={ids:[],source:''},loading=false,modelRequest=0
let auth:OAuthState|null=null,checking=false,authRequest=0
let notes='',clearing=''
let team={open:false,editor:false,text:'',selected:'preset-0',mode:'paused',title:'',notice:'',pending:false,uniform:'',seat:'',seatModel:'',seatPort:'',seatError:''}
let saved:Saved[]=[]
let kit:Kit

export function resetMembers(){
 modelRequest++;loading=false;models={ids:[],source:''}
 form=initial('chatgpt');notes='';clearing=''
 team={...team,open:false,pending:false,mode:'paused',text:'',notice:''}
}
export async function initMembers(k:Kit){
 kit=k
 const stored=await window.orca.storage.get(TEMPLATES)
 if(Array.isArray(stored))saved=stored as Saved[]
 window.orca.storage.onDidChange(()=>void window.orca.storage.get(TEMPLATES).then(v=>{if(Array.isArray(v)){saved=v as Saved[];kit.rerender()}}))
 bridge.on('oauth.changed',state=>void syncOAuth(state as OAuthState))
 setInterval(()=>{if(auth?.pending)void oauth()},1500)
}
export function opened(){
 if(form.provider==='chatgpt')return oauth()
}

export async function syncOAuth(next:OAuthState,fromRoom=false){
 const before=auth
 if(fromRoom&&(!before?.pending||next.pending))return
 authRequest++
 checking=false;auth=next
 kit.rerender()
 if(form.provider!=='chatgpt')return
 if(!next.authorized){modelRequest++;loading=false;models={ids:[],source:''};kit.rerender()}
 if(next.authorized&&!next.pending&&!loading&&(!models.ids.length||before?.pending))await loadModels()
}
async function oauth(action:'status'|'login'|'cancel'='status'){
 if(checking&&action!=='cancel')return
 const id=++authRequest
 checking=true;kit.rerender()
 try{
   const next=await bridge.request('oauth',{action},{timeoutMs:action==='status'?5000:20000})
   if(id===authRequest)await syncOAuth(next)
 }catch{
   if(id===authRequest)auth={authorized:auth?.authorized??false,pending:auth?.pending??false,notice:tr('暂时无法连接认证服务，请点击刷新授权状态')}
 }finally{if(id===authRequest){checking=false;kit.rerender()}}
}
async function loadModels(){
 const id=++modelRequest,{provider,port}=form
 loading=true;kit.rerender()
 try{
   const result=await bridge.request('models',{provider,port})
   if(id===modelRequest)models=result
 }catch{
   if(id===modelRequest)models={ids:[],source:tr('读取模型列表失败，请重试或手动填写 ID')}
 }finally{if(id===modelRequest){loading=false;kit.rerender()}}
}
function choices(runtime:string,model:string,levels?:string[],current=''){
 const values=new Set<string>(levelsFor(runtime,model,levels))
 if(current&&current!=='auto')values.add(current)
 const automatic=autoLevels(runtime,model,levels).length||current==='auto'?['auto']:[]
 return [...automatic,'',...values].map(value=>({value:value||'default',label:say(effortLabel(value))}))
}

function field(parent:HTMLElement,label:string,cls=''){
 const l=kit.el(parent,'label',label,cls)
 return l
}
function select(parent:HTMLElement,label:string,id:string,value:string,options:{value:string,label:string}[],change:(v:string)=>unknown,disabled=false,cls=''){
 const s=document.createElement('select')
 s.id=id;s.disabled=disabled
 for(const o of options)s.add(new Option(o.label,o.value))
 s.value=value
 s.onchange=()=>Promise.resolve().then(()=>change(s.value)).catch(e=>kit.note(say(e instanceof Error?e.message:String(e))))
 field(parent,label,cls).append(s)
 return s
}
function input(parent:HTMLElement,label:string,id:string,value:string,change:(v:string)=>void,placeholder='',cls=''){
 const i=document.createElement('input')
 i.id=id;i.value=value;i.placeholder=placeholder
 i.oninput=()=>{change(i.value);kit.rerender()}
 field(parent,label,cls).append(i)
 return i
}

function serviceView(content:HTMLElement,d:Room){
 const bar=kit.box(content,'row spread wrap divider')
 kit.el(bar,'span',d.online?tr('● 后台在线。停止会结束所有房间的调度，正在进行的请求可能继续运行。'):tr('○ 后台离线。启动后各房间已启用的成员会继续工作。'),d.online?'good':'muted')
 if(d.online)kit.btn(bar,tr('停止所有房间'),()=>kit.confirm(tr('停止后台会结束所有房间的调度和执行中的计划，已发出的请求可能继续运行。确认停止？'),()=>kit.command('service-stop')),'warn')
 else kit.btn(bar,tr('启动后台'),()=>kit.command('service-start'),'primary')
 if(d.legacyService)kit.el(content,'p',tr('后台版本不匹配。请等待各房间任务结束，先停止所有房间，再启动后台。'),'warn')
 if(d.oldReplyLimit)kit.el(content,'p',tr('旧后台仍限制长回复。请停止所有房间，再启动新版后台。'),'warn')
}

function addView(content:HTMLElement,d:Room){
 const peers=d.peers??[],list=models
 const section=kit.el(content,'section','','box')
 kit.el(section,'h3',tr('添加模型'))
 const login=auth,needsLogin=form.provider==='chatgpt'&&(!login?.authorized||login.pending)
 const runtime=seats.find(s=>s.who===form.provider)?.runtime||''
 const specific=list.efforts?.[form.model.trim()]
 const unavailable=form.effort==='auto'&&!form.session&&!autoLevels(runtime,form.model.trim(),specific).length
 const suggested=nextName(form.provider,[...peers,...(d.former??[]).map(who=>({who}))])
 const who=form.alias.trim()||suggested
 const duplicate=peers.some(p=>p.who.toLowerCase()===who.toLowerCase())
 const grid=kit.box(section,'wf-grid')
 select(grid,tr('模型入口'),'m-provider',form.provider,providers.map(p=>({...p,label:say(p.label)})),v=>{
   modelRequest++;loading=false;models={ids:[],source:''};form=initial(v);kit.rerender()
   if(v==='chatgpt')return oauth()
 })
 select(grid,tr('成员角色'),'m-role',form.role,Object.entries(roleNames).map(([value,label])=>({value,label:say(label)})),role=>{form={...form,role};kit.rerender()})
 if(form.provider==='chatgpt'){
   const box=kit.box(section,'row wrap confirm')
   kit.el(box,'strong',login?.pending?(say(login.notice)||tr('等待浏览器授权')):login?.authorized?(list.ids.length?tr('已连接 · {0} 个模型',list.ids.length):tr('已保存授权')):login?tr('未登录'):tr('检查授权中'),login?.authorized&&!login.pending?'good':'')
   if(login?.pending)kit.btn(box,tr('取消授权流程'),()=>oauth('cancel'),'line')
   else kit.btn(box,login?.authorized?tr('重新授权'):tr('登录 ChatGPT'),()=>oauth('login'),'line').disabled=checking
   kit.btn(box,tr('刷新授权状态'),()=>oauth(),'line').disabled=checking
   if(login?.pending&&!login.notice)kit.el(box,'small',tr('请在系统浏览器确认 Roundtable 和账号权限。完成后自动读取模型，3 分钟内有效。'))
   if(!login?.pending&&login?.notice&&login.notice!=='授权成功')kit.el(box,'small',say(login.notice))
 }
 const grid2=kit.box(section,'wf-grid')
 if(form.provider==='local')input(grid2,tr('127.0.0.1 端口'),'m-port',form.port,port=>{modelRequest++;models={ids:[],source:''};form={...form,port}})
 if(form.provider==='gemini')input(grid2,tr('Orca 会话 ID（可选）'),'m-session',form.session,session=>{form={...form,session,model:'',effort:session.trim()?'':'auto'}},tr('留空使用 agy，每位成员独立会话'))
 if(!form.session&&!needsLogin){
   if(list.ids.length)select(grid2,tr('可选模型'),'m-list',list.ids.includes(form.model)?form.model:'__manual',[{value:'__manual',label:tr('手动输入或使用默认模型')},...list.ids.map(id=>({value:id,label:id}))],model=>{form={...form,model:model==='__manual'?'':model,effort:'auto'};kit.rerender()})
   input(grid2,tr('模型 ID'),'m-model',form.model,model=>{form={...form,model,effort:'auto'}},form.provider==='local'?tr('必填，使用本机服务中的模型 ID'):tr('可直接输入，留空使用默认模型'))
 }
 if(form.session)kit.el(grid2,'small',tr('思考等级由 Orca 原生会话控制'),'wide')
 else select(grid2,tr('思考等级'),'m-effort',form.effort||'default',choices(runtime,form.model.trim(),specific,form.effort),v=>{form={...form,effort:v==='default'?'':v};kit.rerender()})
 input(grid2,tr('成员名（可选）'),'m-alias',form.alias,alias=>{form={...form,alias}},suggested)
 if(!form.session&&!needsLogin){
   const row=kit.box(section,'row wrap')
   kit.btn(row,loading?tr('正在读取模型列表…'):list.ids.length?tr('刷新模型列表'):list.source?tr('重试读取模型列表'):tr('读取模型列表'),loadModels,'line').disabled=loading
   if(list.source)kit.el(row,'small',say(list.source))
 }
 if(unavailable)kit.el(section,'p',tr('此模型没有可自动选择的档位，请手动选择。'),'warn')
 if(!form.session&&form.effort==='auto')kit.el(section,'small',tr('讨论用低档，执行用中档，规划、研究作答和复核用高档。更高档位仅手动开启。较高等级可能增加等待时间和用量。'))
 if(!duplicate&&d.former?.includes(who))kit.el(section,'p',tr('重新使用此成员名会继承其历史任务和笔记。'),'warn')
 if(duplicate)kit.el(section,'p',tr('此名称已占用，请换一个名字。'),'warn')
 kit.el(section,'p',tr('添加后不会立即调用。成员被选中回应时会收到加入之后的讨论和房间任务，一条消息通常最多触发 4 次模型调用，同一账号共享额度。'),'muted')
 kit.btn(section,tr('添加并启动 · {0}',who),async()=>{
   const ok=await kit.command('start',who,{provider:form.provider,effort:form.effort,model:form.model.trim(),session:form.session.trim(),role:form.role,port:form.port})
   if(ok){form={...form,alias:'',session:'',effort:form.session?'auto':forNewMember(form.effort)};kit.rerender()}
 },'primary').disabled=needsLogin||unavailable||duplicate||(form.provider==='local'&&!form.model.trim())
}

function seatView(content:HTMLElement,d:Room,peer:Peer,active:boolean){
 const who=peer.who,enabled=available(peer)
 const card=kit.box(content,'divider')
 const head=kit.box(card,'row spread wrap')
 kit.el(head,'strong',who)
 kit.el(head,'span',say(roleNames[peer.role as keyof typeof roleNames]||peer.role),enabled?'good':'muted')
 kit.el(card,'div',[peer.runtime+(peer.port?' :'+peer.port:''),peer.model||(peer.runtime==='orca-chat'?tr('会话指定'):tr('默认模型')),
   peer.runtime==='orca-chat'?'':tr('思考 {0}{1}',say(effortLabel(peer.effort)),(peer.lastEffort?tr('，最近讨论 {0}',say(effortLabel(peer.lastEffort))):''))].filter(Boolean).join(' · '))
 kit.el(card,'div',tr('{0} · 本轮剩余 {1} 次',say(label(peer)),peer.credit),'muted')
 const actions=kit.box(card,'row wrap')
 if(!active){
   kit.btn(actions,enabled?tr('排除'):peer.excluded?tr('启用'):tr('恢复'),()=>kit.command(enabled?'pause':'resume',who),enabled?'line':'primary')
   if(enabled&&!peer.credit)kit.btn(actions,tr('追加两次'),()=>kit.command('resume',who),'line')
   kit.btn(actions,tr('复制配置'),()=>copy(peer),'line')
   kit.btn(actions,tr('解绑'),()=>kit.confirm(tr('解绑 {0}？其历史任务和笔记保留，重新使用此名称会继承。',who),()=>kit.command('detach',who)),'warn')
   if(!enabled&&peer.runtime!=='orca-chat'){
     const s=select(actions,tr('思考等级'),'effort-'+who,peer.effort||'default',choices(peer.runtime,peer.model,peer.levels,peer.effort),v=>kit.command('effort',who,{effort:v==='default'?'':v}))
     s.disabled=!d.online
   }
 }
 kit.btn(actions,tr('成员笔记 · {0}',(peer.notes?.length??0)),()=>{notes=notes===who?'':who;clearing='';kit.rerender()},'line')
 if(notes===who){
   const list=kit.box(card)
   if(!peer.notes?.length)kit.el(list,'small',tr('暂无笔记'))
   for(const n of peer.notes??[])kit.el(list,'div','#'+n.seq+' · '+say(n.role)+' · '+n.text,'muted copy')
   if(!active&&!enabled&&d.online)kit.btn(list,clearing===who?tr('确认清空'):tr('清空笔记'),()=>{
     if(clearing===who){clearing='';return kit.command('forget',who)}
     clearing=who;kit.rerender()
   },clearing===who?'warn':'line')
 }
}
function copy(peer:Peer){
 const provider=peer.provider||seats.find(s=>s.runtime===peer.runtime)?.who||'gemini'
 modelRequest++;loading=false;models={ids:[],source:''}
 form={...initial(provider),effort:forNewMember(peer.effort),model:peer.model,role:peer.role,port:String(peer.port||11434)}
 kit.rerender()
 document.getElementById('m-alias')?.scrollIntoView({block:'center'})
 if(provider==='chatgpt')return oauth()
}

function fill(value:string,choice='custom'){
 team={...team,seat:'',title:JSON.parse(value).name,text:value,selected:choice,editor:false,uniform:'',notice:'',mode:'paused'}
}
async function teamFile(action:'open'|'save'){
 team={...team,pending:true,notice:''};kit.rerender()
 try{
   const result=await bridge.request('team-file',{action,json:action==='save'?stringify(parseTeam(team.text)):''},{timeoutMs:115000})
   if(result.json)fill(result.json)
   if(result.path)team.notice=tr('已保存到 {0}',result.path)
 }catch(e){team.notice=say(e instanceof Error?e.message:String(e))}
 finally{team.pending=false;kit.rerender()}
}
async function storeTemplates(next:Saved[]){
 saved=next
 await window.orca.storage.set(TEMPLATES,next)
}
function teamView(content:HTMLElement,d:Room){
 const peers=d.peers??[],busy=team.pending
 const pick=(choice:string)=>{
   if(choice==='custom'){team={...team,selected:choice,editor:true};return kit.rerender()}
   const [kind,i]=choice.split('-')
   fill(kind==='saved'?saved[Number(i)].json:stringify(presets[Number(i)]),choice);kit.rerender()
 }
 const section=kit.el(content,'details','','box') as HTMLDetailsElement
 section.open=team.open
 section.ontoggle=()=>{if(section.open!==team.open){team.open=section.open;if(team.open&&!team.text)pick('preset-0');kit.rerender()}}
 kit.el(section,'summary',tr('团队预设与导入'))
 if(!team.open)return
 const options=[...presets.map((t,i)=>({label:say(t.name),value:'preset-'+i})),...saved.map((t,i)=>({label:tr('我的 · {0}',t.name),value:'saved-'+i})),{label:tr('自定义 JSON'),value:'custom'}]
 const grid=kit.box(section,'wf-grid')
 select(grid,tr('团队模板'),'t-template',team.selected,options,pick,busy,'wide')
 const tools=kit.box(section,'row wrap')
 kit.btn(tools,tr('导入 JSON 文件'),()=>teamFile('open'),'line').disabled=busy
 const capture=(activeOnly=false)=>{
   const source=peers.filter(p=>(!activeOnly||available(p))&&p.runtime!=='orca-chat')
   if(!source.length){team.notice=tr('没有可提取的独立模型成员。Orca 原生会话需在目标房间单独绑定。');return kit.rerender()}
   fill(stringify(exportTeam(source,tr('我的团队'))))
   if(peers.some(p=>p.runtime==='orca-chat'))team.notice=tr('已跳过 Orca 原生会话，请在目标房间单独绑定。')
   kit.rerender()
 }
 kit.btn(tools,tr('提取当前团队'),()=>capture(),'line').disabled=busy||!peers.length
 if(peers.some(p=>!available(p)))kit.btn(tools,tr('仅提取启用成员'),()=>capture(true),'line').disabled=busy
 kit.btn(tools,team.editor?tr('收起 JSON'):tr('粘贴或编辑 JSON'),()=>{team.editor=!team.editor;kit.rerender()},'line')
 if(team.editor){
   const area=kit.el(section,'textarea','','json') as HTMLTextAreaElement
   area.id='t-json';area.rows=8;area.maxLength=60000;area.value=team.text;area.spellcheck=false
   area.oninput=()=>{
     team={...team,seat:'',text:area.value,selected:'custom',notice:'',mode:'paused'}
     try{team.title=parseTeam(area.value).name}catch{}
     kit.rerender()
   }
 }
 let parsed:Team|null=null,problem=''
 try{parsed=parseTeam(team.text) as Team}catch(e){problem=say((e as Error).message)}
 if(problem)kit.el(section,'p',tr('{0} · 请展开 JSON 编辑',problem),'warn')
 if(parsed){
   const current=parsed
   const rows=preview(current,peers,d.former??[]) as (Team['members'][number]&{status:string})[]
   const conflict=rows.some(m=>m.status==='重名冲突')
   const others=peers.filter(p=>available(p)&&!rows.some(m=>m.who===p.who))
   const same=rows.length>0&&rows.every(m=>m.provider===rows[0].provider)
   const names=kit.box(section,'wf-grid')
   input(names,tr('团队名称'),'t-title',team.title,name=>{team.title=name;if(name.trim())team.text=stringify({...current,name});team.selected='custom';team.notice=''},'','wide')
   if(same){
     const uniform=kit.box(names,'wide')
     field(uniform,tr('统一模型 ID')).setAttribute('for','t-uniform')
     const bar=kit.box(uniform,'row wf-inline')
     const i=document.createElement('input')
     i.id='t-uniform';i.value=team.uniform;i.placeholder=tr('可选，留空保留预设')
     i.oninput=()=>{team.uniform=i.value;kit.rerender()}
     bar.append(i)
     kit.btn(bar,tr('应用到全员'),()=>{fill(stringify({...current,members:current.members.map(m=>({...m,model:team.uniform.trim()}))}));kit.rerender()},'line').disabled=busy||!team.uniform.trim()
   }
   if(!team.title.trim())kit.el(section,'p',tr('请填写团队名称'),'warn')
   kit.el(section,'h3',tr('团队预览 · {0} 人',rows.length))
   if(rows.length===7)kit.el(section,'small',tr('仅这七人参加独立研究时，预计调用 15–22 次，不含失败重试。所有岗位共用各自入口的账号额度。'))
   if(rows.some(m=>m.provider==='local'))kit.el(section,'p',tr('请核对本机模型 ID 和端口。没有本机服务可选「7 人 · 联合研发 · 纯云端」。'),'warn')
   for(const m of rows){
     const row=kit.box(section,'divider')
     const head=kit.box(row,'row spread wrap')
     kit.el(head,'strong',m.who)
     kit.el(head,'span',m.status==='已暂停'?tr('未启用'):say(m.status),m.status==='重名冲突'?'warn':'muted')
     const meta=kit.box(row,'row spread wrap member-row')
     kit.el(meta,'small',[m.provider,m.port,m.model||tr('默认模型'),say(roleNames[m.role as keyof typeof roleNames]),say(effortLabel(m.effort))].filter(Boolean).join(' · '),'grow')
     const open=team.seat===m.who,label=open?tr('收起 · {0}',m.who):tr('配置 · {0}',m.who)
     const b=kit.btn(meta,open?tr('收起'):tr('配置'),()=>{team={...team,seat:open?'':m.who,seatModel:m.model,seatPort:String(m.port||''),seatError:''};kit.rerender()},'line')
     b.setAttribute('aria-label',label);b.title=label;b.disabled=busy
     if(open){
       kit.el(row,'small',say(roles[m.role as keyof typeof roles]))
       const g=kit.box(row,'wf-grid')
       input(g,tr('岗位模型 ID'),'t-seat-model',team.seatModel,v=>{team.seatModel=v},tr('留空使用入口默认模型'))
       if(m.provider==='local')input(g,tr('本机服务端口'),'t-seat-port',team.seatPort,v=>{team.seatPort=v})
       if(team.seatError)kit.el(row,'p',team.seatError,'warn')
       kit.btn(row,tr('更新预览'),()=>{
         try{
           const next=parseTeam(team.text) as Team
           const seat=next.members.find(x=>x.who===m.who)
           if(!seat)throw Error(tr('成员配置已变化，请刷新'))
           seat.model=team.seatModel.trim()
           if(seat.provider==='local')seat.port=team.seatPort
           fill(stringify(parseTeam(stringify(next))))
         }catch(e){team.seatError=say((e as Error).message)}
         kit.rerender()
       },'line').disabled=busy
     }
   }
   kit.el(section,'small',tr('仅导入成员配置。超出高档的思考等级会重置为自动。恢复历史身份会沿用旧笔记与任务。'))
   const keep=kit.box(section,'row wrap')
   kit.btn(keep,tr('保存为我的模板'),async()=>{
     const value=parseTeam(team.text) as Team
     if(saved.some(t=>t.name===value.name)){team.notice=tr('已有同名模板，请先改名');return kit.rerender()}
     await storeTemplates([...saved,{name:value.name,json:stringify(value)}])
     team={...team,selected:'saved-'+(saved.length-1),notice:tr('已保存，可跨项目选用')};kit.rerender()
   },'line').disabled=busy||!team.title.trim()
   kit.btn(keep,tr('导出 JSON'),()=>teamFile('save'),'line').disabled=busy||!team.title.trim()
   if(team.selected.startsWith('saved-'))kit.btn(keep,tr('移出模板'),async()=>{
     await storeTemplates(saved.filter((_,i)=>'saved-'+i!==team.selected))
     team={...team,selected:'custom',notice:tr('已移出模板列表，仍可重新保存')};kit.rerender()
   },'line').disabled=busy
   if(conflict)kit.el(section,'p',tr('请在 JSON 中修改冲突的成员名，现有配置不会被覆盖。'),'warn')
   const grid2=kit.box(section,'wf-grid')
   select(grid2,tr('导入方式'),'t-mode',team.mode,[{value:'paused',label:tr('仅添加缺少的成员，保持排除')},{value:'start',label:tr('启用这支团队，保留其他成员')},{value:'only',label:tr('仅启用这支团队，排除其他成员')}],v=>{team.mode=v;kit.rerender()},busy,'wide')
   if(team.mode==='only'&&others.length)kit.el(section,'p',tr('将排除 {0}',others.map(p=>p.who).join(tr('、'))),'warn')
   if(team.mode!=='paused')kit.el(section,'p',tr('启用后，成员被选中回应时会收到讨论和任务并消耗额度。请先完成对应入口的登录。'),'warn')
   if(!d.online)kit.el(section,'small',tr('导入将启动后台，其他房间已启用的成员也可能继续运行。'))
   kit.btn(section,team.mode==='paused'?tr('导入并保持排除'):tr('确认并启用团队'),async()=>{
     const teamMode=team.mode
     team.notice=''
     if(await kit.command('team-import','',{json:stringify(parseTeam(team.text)),teamMode})){
       team.notice=teamMode==='paused'?tr('已导入。新增成员保持排除。'):tr('已应用团队，请在成员列表查看运行状态。');kit.rerender()
     }
   },'primary').disabled=busy||!!d.legacyService||conflict||!team.title.trim()
 }
 if(team.notice)kit.el(section,'p',team.notice,'good')
}

const fonts=words({sans:'现代无衬线',serif:'编辑衬线',rounded:'人文圆体',mono:'技术等宽'})
const scales=words({compact:'紧凑',default:'标准',large:'舒展'})
export function prefOptions(key:'locale'|'font'|'scale'){
 const labels:Record<string,string>=key==='locale'?{zh:'简体中文',en:'English'}:key==='font'?fonts:scales
 return Object.keys(labels).map(value=>({value,label:labels[value]}))
}
// Narrow windows hide the rail's own controls, so they are here as well.
function prefsView(content:HTMLElement){
 const section=kit.el(content,'section','','box')
 kit.el(section,'h3',tr('外观与语言'))
 const grid=kit.box(section,'wf-grid')
 select(grid,tr('界面语言'),'m-locale',prefs.locale,prefOptions('locale'),v=>kit.setPref('locale',v))
 select(grid,tr('字号'),'m-scale',prefs.scale,prefOptions('scale'),v=>kit.setPref('scale',v))
 select(grid,tr('字体'),'m-font',prefs.font,prefOptions('font'),v=>kit.setPref('font',v),false,'wide')
}
export function membersView(content:HTMLElement,d:Room,active:boolean){
 d={...d,peers:d.peers?.map(p=>normalize({...p}))}
 // Offline is the first thing to fix. Online, stopping everything belongs at the end.
 if(!d.online||d.legacyService||d.oldReplyLimit)serviceView(content,d)
 if(active)kit.el(content,'p',tr('研究或计划进行中，成员配置暂不可改，结束后再调整。'),'muted')
 const peers=d.peers??[]
 const list=kit.el(content,'section')
 kit.el(list,'h3',tr('成员 · {0}',peers.length))
 if(!peers.length)kit.el(list,'p',tr('还没有成员。自动组队会检测本机已登录的模型并分配角色，也可在下方手动添加。'),'muted')
 if(!active&&!peers.length)kit.btn(list,tr('自动组队'),()=>{kit.note(tr('正在检测本机可用的模型…'));return kit.command('team-auto')},'primary').disabled=!!d.legacyService
 for(const peer of peers)seatView(list,d,peer,active)
 if(!active){addView(content,d);teamView(content,d)}
 prefsView(content)
 if(d.online&&!d.legacyService&&!d.oldReplyLimit)serviceView(content,d)
}
