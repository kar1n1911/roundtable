import temml from './vendor/temml.js'
import type {Room,Material,Workflow,SavedWorkflow,Source} from './protocol'
import type {} from 'orca/frame'
import {USER} from '../identity.mjs'
import {roleNames} from '../team/profiles.mjs'
import {effortLabel} from '../runtime/effort.mjs'
import {initMembers,membersView,prefOptions,opened as membersOpened,resetMembers,syncOAuth} from './studio-members'
import {applyPrefs,dayText,FONT_KEY,loadPrefs,LOCALE_KEY,prefs,SCALE_KEY,say,tr,words} from './prefs'
const bridge=window.orca.plugin
const styles=document.createElement('style')
styles.textContent=`
*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--paper);font:var(--text,14px)/1.6 var(--font,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif);--paper:#fbfbfa;--rail:#f1f3f2;--ink:#1d2827;--muted:#667370;--line:#dce1df;--accent:#106b59;--tint:#dcefe8;--card:#fff;--warn:#ac4c27;--warn-tint:#f8e6dc;color-scheme:light}
.dark body,body.dark{--paper:#191c1e;--rail:#141719;--ink:#e7edeb;--muted:#9ba9a6;--line:#32393b;--accent:#83d9bb;--tint:#203e37;--card:#1f2426;--warn:#ffaf85;--warn-tint:#40281d;color-scheme:dark}
button,select,textarea,input{font:inherit;color:inherit}button,select{cursor:pointer;padding:6px 11px;border:1px solid transparent;border-radius:7px;background:transparent;white-space:nowrap;font-size:13px}button:hover,button.sel{background:var(--tint);color:var(--accent)}button:disabled{opacity:.48;cursor:default}button.primary{color:var(--card);background:var(--accent);font-weight:600}button.primary:hover{filter:brightness(.92)}select,.line{background:var(--card);border-color:var(--line)}button:focus-visible,select:focus-visible,textarea:focus-visible,input:focus-visible{outline:2px solid var(--accent)}
html,body{height:100%;overflow:hidden}
#app{display:grid;grid-template-columns:224px minmax(0,1fr);grid-template-rows:minmax(0,1fr);height:100%;overflow:hidden}aside{background:var(--rail);border-right:1px solid var(--line);display:flex;flex-direction:column;gap:14px;min-height:0;padding:20px 14px;overflow:auto}#project{width:100%;text-overflow:ellipsis}.brand{font-size:17px;font-weight:650;letter-spacing:-.4px}.mark{width:27px;height:27px;border:6px dotted var(--accent);border-radius:50%;display:inline-block}nav button{display:flex;width:100%;align-items:center;text-align:left;gap:12px;padding:8px 11px;margin:2px 0;font-weight:520}nav i{font:18px/1 system-ui;width:17px;text-align:center}nav small{margin-left:auto}
.row{display:flex;align-items:center;gap:9px;min-width:0}.spread{justify-content:space-between}.wrap{flex-wrap:wrap}.grow{flex:1;min-width:0}.muted,small{color:var(--muted);font-size:12px}.mono{font-variant-numeric:tabular-nums}.caption{font-size:11px;color:var(--muted);letter-spacing:1.2px;font-weight:600}.good{color:var(--accent)}.warn{color:var(--warn)}
.seat{padding:9px 2px;gap:9px}.cut{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.avatar{flex:none;display:grid;place-items:center;width:29px;height:29px;border-radius:9px;background:var(--tint);color:var(--accent);font-size:13px;font-weight:600}.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);margin-right:5px}.off{opacity:.55}
/* Keep the report in its own scroll track even when notice or footer is hidden. */
main{min-width:0;min-height:0;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr) auto}
#notice{grid-row:2;max-height:18vh;overflow:auto}
.scroll{grid-row:3;overscroll-behavior:contain}
footer{grid-row:4}
aside{overscroll-behavior:contain}
aside>*{flex-shrink:0}
#state{white-space:nowrap;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}#state i{font-style:normal}#state i.on{color:var(--accent)}#state i.off{color:var(--muted)}
#service{justify-content:flex-end;margin-left:auto;flex:0 1 auto;flex-wrap:nowrap;min-width:0}#service button{flex:none;white-space:nowrap}
header{border-bottom:1px solid var(--line);padding:15px 26px}h1,h2,h3,p{margin:0}h1{font-size:19px;letter-spacing:-.4px;flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}h2{font-size:20px;line-height:1.45;font-weight:600}h3{font-size:14px}.scroll{overflow:auto;min-height:0;scrollbar-gutter:stable}#content,footer{max-width:1000px;width:100%;margin:auto;padding:24px 30px}section{margin:0 0 22px}.box{border:1px solid var(--line);background:var(--card);border-radius:12px;padding:16px 19px}.copy{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.85}.report .equation{display:block;overflow-x:auto;padding:.45em 0;text-align:center}.report math{color:inherit;font-size:1.08em}.report{font-size:calc(var(--text,14px) + 1px);padding:12px 0}.stages{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:20px 0}.stage{border-top:3px solid var(--line);padding-top:8px;font-size:13px}.stage.good{border-color:var(--accent)}.stage small{display:block}.divider{padding:15px 0;border-bottom:1px solid var(--line)}.divider:last-child{border-bottom:0}details summary{cursor:pointer}details[open] summary{margin-bottom:10px}.tabs{border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:12px}
.wf-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:9px 0}.wf-grid label{display:block;color:var(--muted);font-size:12px;min-width:0}.wf-grid .wide{grid-column:1/-1;min-width:0}.wf-grid input,.wf-grid select{display:block;color:var(--ink);width:100%;padding:6px 9px;border-radius:7px;border:1px solid var(--line);background:var(--card);margin-top:3px}.wf-grid input:focus{outline:1px solid var(--accent)}.wf-inline{margin-top:3px}.wf-grid .wf-inline input{flex:1;min-width:0;width:auto;margin-top:0}.wf-inline button{flex:none}#wf-editor[open]+#wf-description.muted{display:none}@media(max-width:560px){.wf-grid{grid-template-columns:1fr}.wf-inline{flex-wrap:wrap}.wf-grid .wf-inline input{flex-basis:180px}}#flow{max-width:min(42vw,240px)}#wf-editor,#wf-description{margin-top:5px;font-size:13px}#origin{background:var(--tint);padding:6px 9px;border-radius:7px;margin-bottom:8px}#origin strong{color:var(--accent)}#setup{margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid var(--line)}#actions{margin-left:auto}#options[aria-expanded=true]{background:var(--tint);color:var(--accent)}#setup summary{cursor:pointer;color:var(--accent)}#setup pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 monospace}#materials,#names{max-height:17vh;overflow:auto}#materials .row{align-items:flex-start;margin:5px 0}#materials .grow{min-width:0}#compose.drag{background:var(--tint);border-color:var(--accent)}#drop{color:var(--accent);padding:3px 6px}footer{max-height:62vh;overflow:auto;padding-top:10px;padding-bottom:16px}textarea{width:100%;resize:vertical;min-height:55px;max-height:23vh;background:none;border:0;padding:4px;display:block;margin-bottom:8px}#compose{padding:10px 13px}#compose:focus-within{border-color:var(--accent)}#notice{background:var(--tint);padding:8px 24px;overflow-wrap:anywhere}#notice:empty, [hidden]{display:none!important}.empty{padding:9vh 0 20px;max-width:580px;margin:auto}.empty p{color:var(--muted);margin:10px 0 25px}.empty button{display:block;margin:10px 0;text-align:left;padding:14px;width:100%;white-space:normal}input{accent-color:var(--accent)}.confirm{padding:10px;background:var(--tint);border-radius:8px;margin-bottom:10px}.plan{font-size:13px}#historyItem{width:100%;max-width:100%}#switch{display:flex;flex-direction:column;gap:6px}#switch .row{gap:6px}#switch button{padding:5px 8px}#access{display:flex;flex-direction:column;gap:5px;border:1px solid var(--line);border-radius:9px;padding:7px}#access.perm-workspace{border-color:var(--accent);background:var(--tint)}#access.perm-full{border-color:var(--warn);background:var(--warn-tint)}#access.perm-workspace #permission-note:not(.warn),#access.perm-full #permission-note:not(.warn){color:var(--ink)}#permission-note{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}#permission{width:100%}.edit pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:30vh;overflow:auto;font:12px/1.6 ui-monospace,monospace;background:var(--rail);padding:8px;border-radius:6px;margin:6px 0}.members-link{width:100%}textarea.json{font:12px/1.6 ui-monospace,monospace;min-height:200px;max-height:50vh;border:1px solid var(--line);border-radius:7px;background:var(--card);padding:7px}.seat{cursor:pointer;border-radius:8px}.seat:hover{background:var(--tint)}.plan-form textarea,.plan-form input{width:100%;border:1px solid var(--line);border-radius:7px;background:var(--card);padding:7px;margin:6px 0}.plan-form textarea.json{font:12px/1.6 ui-monospace,monospace;min-height:200px;max-height:50vh}.plan-task{padding:12px 0;border-bottom:1px solid var(--line)}.plan-task:last-child{border-bottom:0}.plan-task details{margin-top:6px}.plan-task pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:12em;overflow:auto;font:12px/1.6 ui-monospace,monospace;background:var(--rail);padding:8px;border-radius:6px;margin:6px 0 0}.taskForm textarea{border:1px solid var(--line);border-radius:7px;background:var(--card);padding:7px;margin:8px 0}.task-confirm{padding:10px;background:var(--tint);border-radius:8px;margin-top:8px}.plan-gate p+p{margin-top:6px}.plan-gate .row{margin-top:12px}.member-row{margin-top:4px}#prefs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding-top:9px;border-top:1px solid var(--line)}#prefs select{width:100%;min-width:0;padding:4px 6px;font-size:12px}#pref-font{grid-column:1/-1;order:1}.member-row small{flex:1 1 140px;min-width:0;overflow-wrap:anywhere}.member-row button{flex:none;margin-left:auto}#switch input{width:0;flex:1;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:5px 9px}.plan-form details{margin-top:8px}.plan-form .row{margin-bottom:4px}#content>p+.box{margin-top:12px}.command{margin:8px 0;flex-wrap:wrap}.command code{font:13px/1.6 ui-monospace,monospace;background:var(--rail);padding:5px 9px;border-radius:6px;overflow-wrap:anywhere;user-select:all}.file{font:12px/1.8 ui-monospace,monospace}.more>summary{padding:6px 4px;font-size:13px;color:var(--muted)}.more[open]{flex-basis:100%}#refresh{padding:4px 10px;font-size:16px;line-height:1.3}.plan-gate .row button.line{margin-left:0}
.callout{background:var(--tint);border-color:transparent}.callout.warn{background:var(--warn-tint);color:inherit}.callout p+p,.callout .row{margin-top:8px}.bar{height:4px;border-radius:2px;background:var(--line);overflow:hidden;margin:10px 0 0}.bar i{display:block;height:100%;background:var(--accent)}.plan-task>div,.plan-task>details{margin-top:3px}.plan-task>.callout{margin:9px 0}.talk .report{font-size:var(--text,14px);padding:0}.talk.mine{background:var(--rail);border-radius:10px;border-bottom:0;padding:11px 15px;margin:12px 0}article>:first-child{margin-top:0!important}article>:last-child{margin-bottom:0}
article{overflow-wrap:anywhere;line-height:1.85}article h2,article h3{margin:22px 0 8px}article h3{font-size:16px}article p{margin:0 0 10px}article pre,.matrix{overflow:auto}article pre,article code{font:13px/1.6 ui-monospace,monospace;background:var(--rail);padding:3px 5px;border-radius:4px}article pre{padding:14px}article ul,article ol{padding-left:22px}article li{margin:5px 0}article li::marker{color:var(--accent)}article hr{border:0;border-top:1px solid var(--line);margin:24px 0}article blockquote{margin:10px 0;border-left:3px solid var(--accent);padding-left:12px;color:var(--muted)}article table{width:100%;border-collapse:collapse;font-size:13px}article th,article td{padding:7px 10px;text-align:left;border:1px solid var(--line);min-width:85px}article th{background:var(--rail)}
@media(max-width:850px){#app{grid-template-columns:180px minmax(0,1fr)}aside{padding:14px 10px}#content,footer,header{padding:13px 15px}.stage{font-size:12px}.stages{gap:5px}.brand{font-size:15px}}
@media(max-width:620px){#app{display:flex;flex-direction:column}main{flex:1}aside{padding:8px;flex-flow:row wrap;gap:6px;border:0;flex:none}nav{display:flex;overflow:auto;order:2;flex:1 0 100%}nav button{justify-content:center;gap:4px;padding:5px}nav i,.brand,#roster,#prefs,nav small,#permission-note{display:none}nav small.warn{display:block;width:6px;height:6px;margin:0;border-radius:50%;background:var(--warn);font-size:0}#access,#access.perm-full,#access.perm-workspace{flex:1 1 0;min-width:0;border:0;padding:0;background:none}#access.perm-full #permission{border-color:var(--warn);color:var(--warn)}#access.perm-workspace #permission{border-color:var(--accent)}.stages{margin:8px 0}#project{width:auto;flex:1 1 0;min-width:0}#switch{order:1;flex:1 0 100%}}@media(max-width:620px){footer{max-height:55vh}footer:not(.open){padding-top:6px;padding-bottom:8px}footer:not(.open) #compose{display:flex;align-items:center;gap:8px;padding:6px 8px}footer:not(.open) #setup,footer:not(.open) #tools,footer:not(.open) #attached,footer:not(.open) #hint{display:none}footer:not(.open) textarea{flex:1 1 0;min-width:0;min-height:0;height:34px;max-height:34px;margin:0;resize:none;overflow:hidden}footer:not(.open) #compose>.row{flex:none;flex-wrap:nowrap}footer:not(.open) #actions{flex-wrap:nowrap;white-space:nowrap}}
`
document.head.append(styles)
// Only static UI markup. All project, model and user text enters through textContent.
document.body.innerHTML=`<div id="app"><aside>
<div class="brand row"><span class="mark"></span>Roundtable</div>
<select id="project" aria-label="项目"></select>
<div id="switch" hidden><div class="row"><input id="path" list="recent" aria-label="项目目录" placeholder="项目目录，如 ~/repos/app"><button id="browse" class="line">浏览…</button></div><datalist id="recent"></datalist><div class="row wrap"><button id="open" class="line">打开</button><button id="folder" class="line">新建空目录</button><button id="create" class="line">新建 Git 项目</button></div><div class="row"><input id="room-name" aria-label="房间名" placeholder="按房间名进入"><button id="enter" class="line">进入</button></div><div class="row wrap"><button id="none" class="line">无项目讨论</button><button id="close-switch" class="line">收起</button></div><small>原生 CLI 会在项目中运行并可能加载项目配置，只打开可信目录。私密资料请用无项目讨论。新建 Git 项目会提交空的初始版本。</small></div>
<div id="access" hidden><select id="permission" aria-label="项目权限"><option value="read">只读</option><option value="workspace">工作区读写</option><option value="full">完全访问</option></select><small id="permission-note"></small><button id="edit-alert" class="line warn" hidden></button></div>
<nav></nav><div id="roster" class="grow" style="flex:1 0 auto"></div>
<div id="prefs" role="group" aria-label="外观与语言"><select id="pref-locale" aria-label="界面语言"></select><select id="pref-scale" aria-label="字号"></select><select id="pref-font" aria-label="字体"></select></div>
</aside>
<main><header class="row spread"><h1></h1><div class="row" id="service"><span id="state" class="muted"></span><button id="start" class="primary" hidden>启动后台</button><button id="refresh" class="line" title="刷新" aria-label="刷新">↻</button></div></header>
<div id="notice" role="status"></div><div class="scroll"><div id="content"></div></div>
<footer><div class="confirm" hidden></div><div id="compose" class="box">
<div id="attached"><div class="row wrap" id="origin" hidden></div><div id="wf-description" hidden></div><div id="materials"></div></div>
<div id="setup" hidden><div class="row wrap" id="settings"><label class="row">工作流 <select id="flow" aria-label="研究工作流"><option value="">自由研究</option></select></label>
<select aria-label="研究上下文预算" id="budget"><option value="0" selected>自动预算</option><option value="32">精简 · 32 KiB</option><option value="64">标准 · 64 KiB</option><option value="96">扩展 · 96 KiB</option></select><label class="muted"><input id="auto" type="checkbox" checked> 自动恢复</label><label class="muted" id="allLabel"><input type="checkbox" id="all"> 包含暂停席位</label>
<details id="choices"><summary id="count"></summary><div id="names" class="row wrap"></div></details></div><details id="wf-editor" hidden><summary><span id="wf-path"></span> · 编辑模板</summary>
<div class="wf-grid">
<label>模板名称<input id="wf-name" maxlength="40" placeholder="输入新名称可另存"></label>
<label>研究阶段<select id="mode"><option value="auto">按分歧复核</option><option value="full">强制复核</option><option value="quick">快速汇总 · 跳过审查</option></select></label>
<label class="wide">研究目标<input id="wf-brief" maxlength="600" placeholder="每轮都会附加的研究要求"></label>
<label>材料说明<input id="wf-requirement" maxlength="240" placeholder="说明需要哪些文件或项目资料"></label>
<label>最少附件数<input id="wf-min" type="number" min="0" max="6" value="0"></label>
<label class="wide">交付格式<input id="wf-output" maxlength="400" placeholder="报告结构、语言和验收要求"></label>
</div><div class="row wrap"><button id="wf-save" class="line">另存模板</button><button id="wf-delete" class="warn" hidden>删除模板</button><small>保存手动选席、预算及恢复设置，未改动选席时由圆桌自动选择，不保存附件和输入框内容。</small></div></details>
</div>
<textarea aria-label="输入内容" rows="2" maxlength="4000"></textarea>
<div class="row spread"><div class="row wrap" id="tools"><input type="file" id="files" multiple hidden><button id="drop" class="line" title="Word、PDF 或 UTF-8 文本，每份最多 6 MiB，可拖入，点击文件名预览">＋ 材料</button><button id="options" class="line" aria-expanded="false" aria-controls="setup">设置</button></div>
<div id="actions" class="row wrap"></div></div></div><div class="muted" id="hint" style="margin-top:5px"></div></footer></main></div>`
// The markup above is Chinese. Its texts are kept, so a new language can be applied at any time.
const fixed:{apply:()=>void}[]=[]
for(const node of document.querySelectorAll('#app *')){
 for(const child of Array.from(node.childNodes))if(child instanceof Text&&/[\u4e00-\u9fff]/.test(child.data)){const source=child.data;fixed.push({apply:()=>{child.data=tr(source)}})}
 for(const name of ['aria-label','placeholder','title']){const source=node.getAttribute(name);if(source)fixed.push({apply:()=>node.setAttribute(name,tr(source))})}
}
const $=<T extends HTMLElement=HTMLElement>(s:string)=>document.querySelector<T>(s)!
const area=$<HTMLTextAreaElement>('textarea'),picker=$<HTMLSelectElement>('#project'),content=$('#content')
const all=$<HTMLInputElement>('#all'),auto=$<HTMLInputElement>('#auto'),budget=$<HTMLSelectElement>('#budget')
const phases:Record<string,string>=words({answer:'独立作答',review:'交叉审查',verify:'分歧复核',summary:'综合报告',done:'已完成',cancelled:'已取消'})
const accessNote:Record<string,string>=words({read:'成员不会直接修改项目',workspace:'成员可直接修改项目文件',full:'成员可读写项目外的文件'})
const states:Record<string,string>=words({open:'待领取',working:'进行中',review:'待复核',done:'完成',blocked:'受阻',running:'执行中',draft:'待批准',planning:'规划中',cancelled:'取消'})
const tabs=words({0:'想法',1:'讨论',2:'任务',3:'计划',4:'历史',5:'成员'} as Record<string,string>)
// Pages keep their numbers. The rail lists what the user decides on first.
const railOrder=[0,3,1,2,4,5]
const planBadge:Record<string,string>=words({draft:'待批准',blocked:'需处理',running:'执行中',planning:'起草中'})
// A delivery waits for the user until its branch is merged or deleted.
const badge=(x?:Room['plan'])=>x?.status==='done'?x.branch?.state==='open'?tr('待合入'):'':planBadge[x?.status??'']
const taskOps:Record<string,string>=words({claim:'领取',release:'退回',submit:'提交',approve:'通过',reject:'需修改',reclaim:'收回',close:'关闭'})
const access:Record<string,string>=words({read:'只读。切换为工作区读写后，原生 CLI 可直接修改项目并运行沙箱命令。',workspace:'原生 CLI 可直接修改项目。agy 自动运行沙箱内命令。文本接口仍需应用编辑。',full:'原生 CLI 可直接读写项目外文件。文本接口仍需应用编辑。'})
const planStates:Record<string,string>=words({consulting:'咨询中',waiting:'上游受阻',draft:'待批准',planning:'拆分中',running:'执行中',blocked:'受阻',cancelled:'已停止',done:'已交付',pending:'待依赖',claimed:'已领取',working:'实现中',testing:'测试中',review:'审查中',approved:'已通过',integrated:'已集成',replaced:'已拆分'})
const quotaWindows:Record<string,string>=words({'five-hour':'五小时额度',weekly:'每周额度'})
function quotaTime(until:string){
 const d=new Date(until)
 if(Number.isNaN(d.getTime()))return until
 const now=new Date(),hm=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')
 return d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()&&d.getDate()===now.getDate()?hm:dayText(d)+' '+hm
}
const runners=['','node','python','npm']
const approval='批准后，成员会把所列源码、改动和测试日志发送给对应模型，并以你的本机权限运行测试，新代码可访问本机和网络。改动只写入隔离副本，完成后提交到新的本地分支，不会自动推送或合并。'
const approvalMore='批准不改变房间权限，也不改动当前工作目录中的文件。成员可在批准范围内拆分任务、调整依赖并相互咨询，共享模块信息和消息，可能增加调用量。仅在可信环境执行。'
const fullAccess='本房间所有成员都能读取并向模型发送项目外文件。原生 CLI 可直接写入项目外文件，Codex 将解除命令沙箱，可能访问网络。仅在可信环境开启。后台重启恢复只读。'
const short=(v:string,n=90)=>v.length>n?v.slice(0,n)+'…':v
const time=(v=0)=>(v<60?'':tr('{0}分 ',Math.floor(v/60)))+v%60+tr('秒')
const drafts=new Map<string,string>()
let room='',tab=0,board:Room|null=null,roomGen=0,navGen=0,report='',signature='',historyRound=''
let pending:{gen:number,id:string|null}|null=null
let writer:{gen:number}|null=null
let flowError='',boardError=''
const serial={board:0,flows:0,history:0,report:0,message:0,export:0,recent:0,browse:0}
function ticket(key:keyof typeof serial){
 const gen=roomGen,n=++serial[key]
 return ()=>gen===roomGen&&serial[key]===n
}
function switching(){
 if(!pending)return false
 note(tr('正在切换，未发送'))
 return true
}
let optionsOpen=false,talkEnd=true
// Submitting evidence or asking for changes needs a note, typed under the task itself.
let taskForm:{id:number,op:'submit'|'reject',text:string}|null=null
let taskConfirm:{id:number,op:'reclaim'|'close'}|null=null
// The plan form: the goal for a generated draft, a pasted or revised JSON plan, and the test runner.
let planForm={goal:'',change:'',json:'',test:'',editing:false,rawVersion:null as number|null,jsonEdited:false}
let history:{round:string,question:string,source?:Source,phases:string[]}[]=[]
const cache=new Map<string,{label:string,who:string,body:string}[]>()
function el(parent:HTMLElement,tag:string,text='',cls=''){
 const e=document.createElement(tag);e.className=cls;e.textContent=text;parent.append(e);return e
}
const box=(p:HTMLElement,cls='')=>el(p,'div','',cls)
const errorText=(e:unknown)=>say(e instanceof Error?e.message:String(e))
function note(t=''){$('#notice').textContent=t}
function guard(fn:()=>unknown){return async()=>{
 const gen=roomGen
 try{await fn()}catch(e){if(gen===roomGen)note(errorText(e))}
}}
function btn(p:HTMLElement,title:string,fn:()=>unknown,cls=''){
 const b=el(p,'button',title,cls) as HTMLButtonElement;b.onclick=guard(fn);return b
}
const uploads=$<HTMLInputElement>('#files')
const excluded=new Set<string>()
let materials:Material[]=[],reading=false
let rosterLock:Set<string>|null=null
const included=(name:string)=>rosterLock?rosterLock.has(name):!excluded.has(name)
const seats=()=> (board?.peers??[]).filter(p=>(all.checked||!p.paused)&&included(p.who))
// Untouched checkboxes leave the seats to the scheduler, which weighs the question, strengths and quota.
const chosen=()=>!!rosterLock||all.checked||(board?.peers??[]).some(p=>!p.paused&&excluded.has(p.who))
const flow=$<HTMLSelectElement>('#flow'),mode=$<HTMLSelectElement>('#mode')
const field=(key:string)=>$<HTMLInputElement>('#wf-'+key)
const editor=$<HTMLDetailsElement>('#wf-editor')
let templates:SavedWorkflow[]=[],missing:string[]=[]
const currentFlow=()=>templates.find(x=>x.id===flow.value)
function showFlows(items:SavedWorkflow[],id=''){
 templates=items
 flow.replaceChildren(new Option(tr('自由研究'),''))
 for(const item of items)flow.add(new Option((item.builtin?say(item.name):tr('我的 · {0}',item.name)),item.id))
 flow.add(new Option(tr('＋ 新建工作流'),'new'))
 flow.value=id
}
function workflowValue():Workflow{
 return {name:field('name').value.trim(),brief:field('brief').value.trim(),requirement:field('requirement').value.trim(),
   output:field('output').value.trim(),minFiles:Number(field('min').value),mode:mode.value as Workflow['mode'],
   participants:chosen()?seats().map(p=>p.who):[],budget:Number(budget.value),recover:auto.checked}
}
function selectFlow(){
 const item=currentFlow(),peers=board?.peers??[]
 missing=[]
 $('.confirm').hidden=true
 editor.hidden=!flow.value;editor.open=flow.value==='new'
 $('#wf-delete').hidden=!item||item.builtin
 for(const key of ['name','brief','requirement','output'] as const)field(key).value=item?.[key]??''
 field('min').value=String(item?.minFiles??0)
 mode.value=item?.mode??'auto'
 if(flow.value!=='new'){
   budget.value=String(item?.budget??0);auto.checked=item?.recover??true
   rosterLock=null;excluded.clear();all.checked=false
   if(item?.participants.length){
     rosterLock=new Set(item.participants)
     all.checked=peers.some(p=>p.paused&&included(p.who))
   }
 }
 note();rerender()
}
function renderFlow(n:number){
 const min=Number(field('min').value)
 const stages=mode.value==='quick'?tr('作答 → 汇总'):mode.value==='full'?tr('作答 → 审查 → 强制复核 → 汇总'):tr('作答 → 审查 → 按分歧复核 → 汇总')
 $('#wf-path').textContent=stages+' · '+(min?tr('已添加 {0} 份，至少需 {1} 份',materials.length,min):tr('材料可选'))
 $('#wf-description').hidden=!flow.value
 $('#wf-description').textContent=missing.length?tr('缺少席位 {0}，请重新选席或更换模板。',missing.join(tr('、'))):say(field('requirement').value)
 $('#wf-description').className=missing.length?'warn':'muted'
 $('#wf-save').textContent=currentFlow()&&!currentFlow()?.builtin&&field('name').value.trim()===currentFlow()?.name?tr('更新模板'):tr('另存模板')
 $('#wf-save').toggleAttribute('disabled',n<2||missing.length>0)
}
flow.onchange=selectFlow
editor.oninput=()=>{rerender()}
async function changeFlow(action:'save'|'delete'){
 if(switching())return
 const item=currentFlow(),value=workflowValue(),selection=flow.value,target=room
 if(action==='save'&&item?.builtin&&value.name===item.name){
   field('name').focus();field('name').select()
   throw Error(tr('请填写新名称，内置模板会保留'))
 }
 const id=item&&!item.builtin&&(action==='delete'||item.name===value.name)?item.id:undefined
 const current=ticket('flows')
 try{
   const {items}=await bridge.request('workflows',{room:target,action,...(id?{id}:{}),...(action==='save'?{value}:{})})
   if(!current()||flow.value!==selection)return
   flowError=''
   showFlows(items,action==='save'?items[0].id:'')
 }catch(e){if(current())note(errorText(e));return}
 selectFlow();note(action==='save'?tr('模板已保存到当前房间'):tr('模板已删除'))
}
$('#wf-save').onclick=guard(()=>changeFlow('save'))
$('#wf-delete').onclick=()=>confirmAction(tr('删除模板「{0}」？已生成的报告会保留。',currentFlow()?.name),()=>changeFlow('delete'))
const intents=words({ask:'追问',experiment:'补充实验',review:'二次审查',revise:'修订'})
let continuation:Source|undefined
function originText(source:Source){
 return intents[source.kind]+' · '+source.round.slice(0,8)+' / '+phases[source.phase]
}
function focusReport(id:string,phase=''){
 if(tab!==4)navigate(4)
 historyRound=id;report=phase;rerender()
}
function startFrom(source:Source){
 if(board?.study&&!['done','cancelled'].includes(board.study.phase)||['running','planning'].includes(board?.plan?.status??'')){
   note(tr('请先等待当前研究或计划结束'));return
 }
 continuation=source
 if(tab!==0)navigate(0)
 $('.confirm').hidden=true
 rerender();area.focus()
}
function sourceBar(){
 const bar=$('#origin')
 bar.replaceChildren()
 const ref=continuation
 bar.hidden=!ref
 if(!ref)return
 el(bar,'strong',originText(ref))
 el(bar,'small',tr('仅继承原题和此阶段公开稿，按预算节选'))
 btn(bar,tr('查看来源'),()=>focusReport(ref.round,ref.phase),'line')
 btn(bar,tr('移除来源'),()=>{continuation=undefined;$('.confirm').hidden=true;rerender()},'line')
}
function resetSetup(){
 continuation=undefined
 flow.value='';editor.hidden=true;editor.open=false;missing=[];mode.value='auto';field('min').value='0'
 $('#wf-description').hidden=true
 materials=[];rosterLock=null;excluded.clear();reading=false;all.checked=false;optionsOpen=false
 $<HTMLDetailsElement>('#choices').open=false
 $('#materials').replaceChildren()
}
// At 620px and below the composer folds to one line until it has focus, a draft, materials, a continuation or a workflow.
const foot=$('footer')
function fit(){foot.classList.toggle('open',foot.contains(document.activeElement)||!!area.value||materials.length>0||tab===0&&(!!continuation||!!flow.value))}
function renderFiles(){fit()
 const list=$('#materials')
 list.replaceChildren()
 for(const f of materials){
   const row=box(list,'row')
   const item=el(row,'details','','grow')
   el(item,'summary',tr('{0} · {1} 字符{2}',f.name,f.text.length,(f.clipped?tr(' · 已节选'):'')),'cut').title=tr('查看将参与研究的文字')
   el(item,'pre',f.text)
   btn(row,tr('移除'),()=>{materials=materials.filter(v=>v!==f);$('.confirm').hidden=true;renderFiles();rerender()},'line')
 }
 $('#drop').textContent=reading?tr('正在提取文字…'):materials.length?tr('＋ 材料 · {0}/6',materials.length):tr('＋ 材料')
}
async function addFiles(files:File[]){
 if(switching()||reading||tab!==0||$('#compose').hidden||!files.length)return
 const token=roomGen
 reading=true;$('.confirm').hidden=true;renderFiles();rerender()
 const errors:string[]=[]
 try{
   for(const file of files){
     if(token!==roomGen)return
     if(materials.length>=6){errors.push(tr('最多添加 6 份材料'));break}
     try{
       if(!file.size||file.size>6*1024*1024)throw Error(tr('请选择非空且不超过 6 MiB 的文件'))
       if(materials.some(m=>m.name===file.name))throw Error(tr('文件重名'))
       const id=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
       const step=48*1024
       for(let offset=0;offset<file.size;offset+=step){
         const data=new Uint8Array(await file.slice(offset,offset+step).arrayBuffer())
         if(token!==roomGen)return
         const chunk=btoa(String.fromCharCode(...data))
         const result=await bridge.request('material',{id,name:file.name,offset,chunk,last:offset+step>=file.size})
         if(token!==roomGen)return
         if(result.file){
           const next=[...materials,result.file]
           if(new TextEncoder().encode(JSON.stringify(next)).length>192*1024)throw Error(tr('材料合计超过 192 KiB'))
           materials=next
         }
       }
     }catch(e){errors.push(file.name+' · '+errorText(e))}
   }
 }finally{
   if(token===roomGen){reading=false;renderFiles();rerender();note(errors.join(' / '))}
 }
}
$('#drop').onclick=()=>uploads.click()
uploads.onchange=()=>{const files=Array.from(uploads.files??[]);uploads.value='';void addFiles(files)}
const compose=$('#compose')
compose.ondragover=e=>{if(tab===0){e.preventDefault();compose.classList.add('drag')}}
compose.ondragleave=()=>compose.classList.remove('drag')
compose.ondrop=e=>{e.preventDefault();compose.classList.remove('drag');void addFiles(Array.from(e.dataTransfer?.files??[]))}
compose.oninput=()=>{$('.confirm').hidden=true}
function confirmAction(message:string,fn:()=>unknown){
 if(switching())return
 const c=$('.confirm');c.hidden=false;c.replaceChildren();el(c,'div',message,'copy')
 const close=()=>{c.hidden=true}
 btn(c,tr('取消'),close);btn(c,tr('确认'),()=>{close();return fn()},'primary')
}
function navigate(n:number){
 drafts.set(room+':'+tab,area.value);tab=n;talkEnd=true;area.value=drafts.get(room+':'+tab)??''
 $('.confirm').hidden=true;historyRound='';report='';signature='';$('.scroll').scrollTop=0;paint()
 if(n===4)void loadHistory(room)
 if(n===5)void guard(membersOpened)()
}
// Events are stored in UTC without a zone.
function localTime(at:string){
 const d=new Date(at.replace(' ','T')+'Z'),two=(n:number)=>String(n).padStart(2,'0')
 if(Number.isNaN(d.getTime()))return at
 const now=new Date(),clock=two(d.getHours())+':'+two(d.getMinutes()),sameYear=d.getFullYear()===now.getFullYear()
 return d.toDateString()===now.toDateString()?clock:(sameYear?dayText(d):prefs.locale==='zh'?d.getFullYear()+'年'+dayText(d):dayText(d)+' '+d.getFullYear())+' '+clock
}
function heading(){
 const id=pending?.id??room
 if(picker.options[0]?.dataset.temporary&&picker.options[0].value!==id)picker.options[0].remove()
 if(id&&!Array.from(picker.options).some(o=>o.value===id)){
   const option=new Option(id,id)
   if(pending)option.dataset.temporary='true'
   picker.add(option,0)
 }
 picker.value=id
 // A project opened for the first time is not in the list yet, so its option starts as a bare room id.
 const chosen=picker.selectedOptions[0]
 if(!pending&&chosen?.text===id&&board?.project?.name)chosen.text=board.project.name
 const label=picker.selectedOptions[0]?.text||id
 const title=pending?tr('切换中→{0}',(pending.id?label:'…')):tabs[tab]+' · '+(board?.project?.name||label)
 $('h1').textContent=title;$('h1').title=title
 picker.title=pending?title:board?.project?.path??id
}
type ProjectRequest={mode:string,path:string,room:string}
async function request(id:string|null,project?:ProjectRequest,init=false){
 const gen=++navGen
 if(pending&&id&&id===room&&!project){
   pending=null;heading();note()
   return
 }
 pending={gen,id};heading();note()
 try{
   if(init){
     // Start shared setup before a host open can supersede initial navigation.
     await Promise.all([orca.document!.get(),initMembers(kit)])
     if(gen!==navGen)return
   }
   if(project){
     if(['open','folder','create'].includes(project.mode)&&!project.path)throw Error(tr('请填写项目目录'))
     if(project.mode==='room'&&!project.room)throw Error(tr('请填写房间名'))
     const x=await bridge.request('project',project)
     if(gen!==navGen)return
     if(!x.room)throw Error(tr('未找到房间'))
     id=x.room;pending={gen,id};heading()
   }
   const data=await bridge.request('studio-list',{})
   if(gen!==navGen)return
   picker.replaceChildren()
   for(const x of data.rooms)picker.add(new Option(x.project?.name??(x.room==='main'?tr('无项目讨论'):x.room),x.room))
   picker.add(new Option(tr('＋ 打开项目目录…'),'+'))
   if(project)$<HTMLInputElement>('#path').value=''
   commit(id||data.current||data.rooms[0]?.room||'main',project?.mode==='open'||project?.mode==='create')
 }catch(e){
   if(gen!==navGen)return
   pending=null;heading();note(errorText(e))
 }
}
let waitingGoal=''
function commit(id:string,carry=false){
 const transfer=carry&&tab===0&&waitingGoal&&area.value.trim()===waitingGoal?waitingGoal:''
 waitingGoal=''
 drafts.set(room+':'+tab,area.value)
 pending=null;room=id;roomGen++
 taskForm=null;taskConfirm=null;talkEnd=true;resetMembers()
 planForm={goal:'',change:'',json:'',test:'',editing:false,rawVersion:null,jsonEdited:false}
 resetSetup();board=null;history=[];report='';signature='';historyRound='';cache.clear()
 if(tab!==4)tab=0
 area.value=drafts.get(id+':'+tab)||transfer;renderFiles()
 $('.confirm').hidden=true;$('#switch').hidden=true;$('#access').hidden=true;$('#edit-alert').hidden=true
 $('#start').hidden=true;$('#state').replaceChildren();$('nav').replaceChildren()
 content.replaceChildren();$('#roster').replaceChildren();$('footer').hidden=true
 note(tr('正在读取圆桌…'));showFlows([]);heading()
 void bridge.request('studio-focus',{room:id}).catch(()=>{})
 flowError=boardError=''
 void loadFlows(id);void readBoard(id)
 if(tab===4)void loadHistory(id)
}
async function loadHistory(id:string){
 const current=ticket('history')
 try{
   const result=await bridge.request('studio-history',{room:id})
   if(!current()||tab!==4)return
   history=result.items;rerender()
 }catch(e){if(current()&&tab===4)note(errorText(e))}
}
async function loadFlows(id:string){
 const current=ticket('flows')
 try{
   const {items}=await bridge.request('workflows',{room:id,action:'list'})
   if(!current())return
   if(flowError&&$('#notice').textContent===flowError)note()
   flowError='';showFlows(items,flow.value)
 }catch(e){if(current()){flowError=errorText(e);note(flowError)}}
}
function acceptBoard(next:Room){
 if(board?.study?.round!==next.study?.round){report='';$('.confirm').hidden=true}
 board=next
 if(next.oauth)void syncOAuth(next.oauth,true)
 paint()
}
async function readBoard(id:string){
 const current=ticket('board')
 try{
   const next=await bridge.request('room',{room:id,op:'read'})
   if(!current())return
   const message=$('#notice').textContent
   if(message===tr('正在读取圆桌…')||message===boardError)note()
   boardError='';acceptBoard(next)
 }catch(e){if(current()){boardError=errorText(e);note(boardError)}}
}
function refresh(manual=false){
 if(pending||writer?.gen===roomGen)return
 if(!room){void request(null);return}
 if(manual){signature='';note()}
 void readBoard(room)
 if(manual||flowError)void loadFlows(room)
 if(tab===4)void loadHistory(room)
}
async function command(action:string,op='read',body='',extra:Record<string,unknown>={},member=''){
 if(switching()||!room)return false
 if(writer?.gen===roomGen){note(tr('正在提交，请稍后再试'));return false}
 const lock={gen:roomGen},id=room,sentTab=tab
 writer=lock
 // Invalidate even a read that resolves before the write response.
 serial.board++
 try{
   const next=await bridge.request('room',{action,member,op,body,...extra,room:id})
   if(lock.gen!==roomGen)return false
   if(body){
     const key=id+':'+sentTab
     if(sentTab===tab&&body===area.value)area.value=''
     if(drafts.get(key)===body)drafts.delete(key)
   }
   if(action==='research'){report='';waitingGoal='';resetSetup();renderFiles()}
   note();acceptBoard(next)
   return true
 }catch(e){
   if(lock.gen===roomGen)note(errorText(e))
   return false
 }finally{
   if(writer===lock){
     writer=null
     if(lock.gen===roomGen)void readBoard(id)
   }
 }
}
function post(op:string){
 if(switching())return
 const body=area.value.trim()
 const workflow=op==='research'&&flow.value?workflowValue():null
 if(op==='research'&&continuation?.kind==='ask'&&!body){note(tr('请填写追问内容'));area.focus();return}
 if(!body&&!workflow&&!continuation){note(tr('请先输入内容'));return}
 if(workflow){
   if(missing.length){optionsOpen=true;rerender();throw Error(tr('请先重新选择成员'))}
   if(!workflow.name||!workflow.brief||!workflow.requirement||!workflow.output){optionsOpen=true;editor.open=true;rerender();throw Error(tr('请补全工作流设置'))}
   if(materials.length<workflow.minFiles)throw Error(tr('至少需要 {0} 份材料',workflow.minFiles))
 }
 area.value=body
 if(op!=='research')return command('',op,body)
 if(reading||!board?.online||seats().length<2)return
 const manual=chosen(),selected=seats(),participants=selected.map(p=>p.who)
 const paused=selected.filter(p=>p.paused).map(p=>p.who)
 const options={...(continuation?{continuation}:{}),...(workflow?{workflow}:{}),...(manual?{all:paused.length>0,participants}:{}),budget:Number(budget.value),recover:auto.checked,...(materials.length?{materials}:{})}
 const start=()=>{
   if(manual&&selected.some(p=>!board?.peers?.some(x=>x.who===p.who&&x.paused===p.paused&&x.model===p.model)))throw Error(tr('成员配置已变化，请重新确认'))
   return command('research','read',body,options)
 }
 const message=[],receivers=manual?participants.join(tr('、')):tr('自动选出的 2–3 位成员（从 {0} 中选择）',participants.join(tr('、')))
 if(continuation)message.push(tr('{0}。将上轮题目和此阶段的公开稿发送给 {1}，可能按预算节选。',originText(continuation),receivers))
 if(materials.length)message.push(tr('向 {0} 发送 {1} 份材料的提取文字，可能按预算节选。报告在房间内公开。',receivers,materials.length))
 if(paused.length)message.push(tr('恢复 {0}，研究后仍保持启用。',paused.join(tr('、'))))
 if(message.length)confirmAction(tr('{0} 确认发起研究？',message.join(' ')),start)
 else return start()
}
function rerender(){signature='';paint()}
function setPermission(permission:string){
 return command('permission','read','',{permission})
}
const permissionSelect=$<HTMLSelectElement>('#permission')
$('#edit-alert').onclick=()=>{$('.scroll').scrollTop=0;content.querySelector<HTMLButtonElement>('.edit button.primary')?.focus()}
permissionSelect.onchange=guard(()=>{
 const value=permissionSelect.value,current=board?.permission??'read',edits=board?.edits?.length??0
 // Show the room's real mode until the change is confirmed and the daemon reports it.
 permissionSelect.value=current
 if(value===current)return
 const cleared=edits?tr('切换权限将清空 {0} 项待审批编辑。',edits):''
 if(value==='full')return confirmAction(tr(fullAccess)+cleared+tr('确认开启完全访问？'),()=>setPermission('full'))
 if(cleared)return confirmAction(tr('{0}确认切换为{1}？',cleared,({read:tr('只读'),workspace:tr('工作区读写')}[value]??value)),()=>setPermission(value))
 return setPermission(value)
})
// Long messages arrive in pages; fetch them all into the element on request.
function fullText(parent:HTMLElement,body:HTMLElement,key:string,show=(text:string)=>{body.textContent=text}){
 btn(parent,tr('展开全文'),async()=>{
   const id=room,current=ticket('message')
   let text='',pages=1
   for(let page=0;page<pages;page++){
     const x=await bridge.request('message-page',{room:id,key,page}).catch(e=>{if(current())note(errorText(e))})
     if(!current()||!x)return
     pages=x.pages;text+=x.text
   }
   show(text)
 },'line')
}
function editsView(d:Room,blocked:boolean){
 const edits=d.edits??[]
 if(!edits.length)return
 const section=el(content,'section','','box edit')
 el(section,'h3',tr('待审批编辑 · {0}',edits.length))
 el(section,'small',tr('文本接口成员提出的修改。应用后才写入项目，文件已变化时需放弃并重新生成。'))
 for(const e of edits){
   const row=box(section,'divider')
   el(row,'strong',e.who+'  ·  '+e.path,'copy')
   if(e.before){
     const before=el(row,'details') as HTMLDetailsElement
     el(before,'summary',tr('原文 · {0} 字符',e.before.length));el(before,'pre',e.before)
   }else el(row,'div',tr('新建文件'),'muted')
   const after=el(row,'details') as HTMLDetailsElement
   after.open=e.after.length<=600
   el(after,'summary',tr('替换为 · {0} 字符',e.after.length));el(after,'pre',e.after)
   const actions=box(row,'row wrap')
   btn(actions,tr('应用编辑'),()=>command('apply-edit','read','',{editId:e.id}),'primary').disabled=blocked||!d.online
   btn(actions,tr('放弃编辑'),()=>command('reject-edit','read','',{editId:e.id}),'line').disabled=blocked||!d.online
 }
}
function advanced(parent:HTMLElement,repo:string){
 const previous=parent.querySelector<HTMLDetailsElement>(':scope > details.advanced')
 const details=el(parent,'details','','advanced') as HTMLDetailsElement
 details.open=previous?.open??false
 previous?.remove()
 el(details,'summary',tr('高级'))
 el(details,'div',repo||tr('未选择项目'),'muted copy')
 btn(details,tr('选择仓库'),()=>{picker.value='+';picker.dispatchEvent(new Event('change'))},'line')
 const runner=box(details,'row wrap')
 el(runner,'small',tr('测试方式'))
 for(const k of runners)btn(runner,k||tr('自动推断'),()=>{
   planForm.test=k;rerender()
 },planForm.test===k?'sel':'line')
}
async function generateGoal(d:Room,goal:string){
 if(switching())return
 if(!d.project?.path){
   if(tab!==0)navigate(0)
   area.value=waitingGoal=goal
   area.focus();fit()
   note(tr('请先选择一个干净的 Git 仓库，再点击开始。'))
   return
 }
 const gen=roomGen
 if(await planCommand(d,'plan-generate',goal)&&gen===roomGen){
   planForm.goal=goal;planForm.editing=false
   if(tab===0&&area.value.trim()===goal){area.value='';waitingGoal=''}
   if(tab===0)navigate(3)
 }
}
// The user brings a goal, not a team. An empty room gets the models this machine is signed in to.
function formTeam(){
 note(tr('正在检测本机可用的模型…'))
 return command('team-auto')
}
async function startGoal(){
 if(switching()||!board?.online||reading||writer?.gen===roomGen)return
 // A continuation, attachments or an explicit research setup already specify intent.
 if(continuation||flow.value||materials.length||excluded.size||all.checked)return post('research')
 const goal=area.value.trim()
 if(!goal){note(tr('先说说你的想法'));area.focus();return}
 if(!board.peers?.length){
   if(!await formTeam()||switching()||!board?.peers?.length||area.value.trim()!==goal)return
   return startGoal()
 }
 const lock={gen:roomGen},d=board
 writer=lock
 serial.board++
 note(tr('正在理解你的想法…'))
 let route:'research'|'plan'
 try{
   route=(await bridge.request('goal-route',{room,goal})).route
 }finally{
   if(writer===lock)writer=null
 }
 if(lock.gen!==roomGen||switching())return
 note()
 if(tab!==0||area.value.trim()!==goal||continuation||flow.value||materials.length||reading||excluded.size||all.checked)return
 if(route==='plan')return generateGoal(d,goal)
 return post('research')
}
function planCommand(d:Room,action:string,goal=planForm.goal.trim(),change=''){
 const x=d.plan
 const repo=d.project?.path??x?.spec?.repo??''
 return command(action,'read','',{version:x?.version??0,hash:x?.hash??'',repo,
   ...(planForm.test?{test:planForm.test}:action==='plan-approve'&&!x?.spec?.gates?{test:'node'}:{}),
   json:action==='plan-draft'?planForm.json:'',goal:action==='plan-generate'?goal:'',...(change?{change}:{})})
}
async function savePlan(d:Room,action:'plan-generate'|'plan-draft',goal?:string,change?:string){
 const gen=roomGen
 if(await planCommand(d,action,goal,change)&&gen===roomGen){
   planForm={...planForm,editing:false,change:'',json:'',jsonEdited:false}
   rerender()
 }
}
// Only a starting point that weakens the check is worth the user's attention.
function checkStart(c:{expect:string,before?:string}){
 return c.before==='timeout'?tr(' · 改动前运行超时，未能确认起点')
   :c.expect==='new'&&c.before==='pass'?tr(' · 改动前已经通过，不能证明改动有效')
   :c.expect==='keep'&&c.before==='fail'?tr(' · 改动前就不通过，已跳过，请人工核对'):''
}
// The result comes first: where the work is, how to take it, and what members flagged for later.
function deliveryView(x:NonNullable<Room['plan']>,goal:string){
 const card=el(content,'section','','box'),branch=x.branch
 // Compared with the service's own text, which is always Chinese.
 const suffix=branch?'已提交到分支 '+branch.name+'（未合并）':''
 const text=suffix&&x.summary?.endsWith(suffix)?x.summary.slice(0,-suffix.length).trimEnd():x.summary
 // The goal is already the heading above.
 const summary=text?.startsWith(goal)?text.slice(goal.length).trim():text
 el(card,'h3',tr('交付结果'))
 if(summary)el(card,'div',summary,'copy')
 if(branch){
   const {state,files,target}=branch,merge='git merge '+branch.name
   el(card,'p',state==='merged'?tr('已合入当前代码 · 分支 {0}',branch.name):state==='deleted'?tr('分支 {0} 已删除，改动没有合入',branch.name):tr('已提交到分支 {0} · {1}（未合并）',branch.name,branch.commit.slice(0,10)),state==='deleted'?'warn copy':'good copy')
   if(state!=='merged'&&state!=='deleted'){
     // A click covers the usual case. The command is for when the two branches have moved apart.
     if(target&&board?.online){
       el(card,'p',tr('合入前，新计划仍从当前代码开始。'),'muted copy')
       btn(card,tr('合入当前分支'),()=>confirmAction(tr('将 {0} 快进合入 {1}？只改本地，不推送。',branch.name,target.replace('refs/heads/','')),()=>command('plan-merge','read','',{version:x.version,commit:branch.commit,target})),'primary')
     }else{
       el(card,'p',tr('工作区有未提交改动或当前分支有新提交时，需要在项目目录运行下面的命令合入。合入前，新计划仍从当前代码开始。'),'muted copy')
       const row=box(card,'row command'),code=el(row,'code',merge,'grow')
       btn(row,tr('复制命令'),async()=>{
         try{await navigator.clipboard.writeText(merge);note(tr('已复制 {0}',merge))}
         catch{getSelection()?.selectAllChildren(code);note(tr('未能写入剪贴板，命令已选中，请手动复制'))}
       },'line')
     }
   }
   if(files?.length){
     const sum=(key:'added'|'removed')=>files.reduce((n,f)=>n+f[key],0)
     const list=el(card,'details');list.dataset.key='delivery-files'
     el(list,'summary',tr('改动 {0} 个文件 · +{1} −{2}',files.length,sum('added'),sum('removed')),'muted')
     for(const f of files)el(list,'div',tr('{0}　+{1} −{2}',f.path,f.added,f.removed),'copy file')
   }
 }
 if(x.branchError)el(card,'p',tr('分支交付失败 · {0}',x.branchError),'warn copy')
 for(const n of x.gateNotes??[])if(!x.summary?.includes(n))el(card,'div',n,'copy')
 const notes=(x.messages??[]).filter(m=>m.kind==='消息'&&m.to==='全员')
 if(notes.length){
   // Mostly agreements between members. The latest shows in the title, 执行细节 keeps the full text.
   const more=el(card,'details');more.dataset.key='delivery-notes'
   el(more,'summary',tr('成员留言 {0} 条 · {1}',notes.length,short(notes.at(-1)!.body.replace(/\s+/g,' '),40)),'muted')
   for(const m of notes.slice(-5))el(more,'div',tr('{0} · {1}　{2}',m.task,m.from,short(m.body,140)),'copy')
 }
}
function planView(d:Room,study:boolean){
 const x=d.plan,s=x?.spec,busy=x?.status==='running'||x?.status==='planning'
 const head=box(content,'row spread wrap')
 head.style.marginBottom='10px'
 el(head,'h2',x?tr('计划 v{0}  ·  {1}',x.version,(planStates[x.status]||x.status)):tr('执行计划'))
 if(!d.project&&!x){
   el(content,'p',tr('讨论、研究和任务不需要目录。要执行代码计划，请先在左侧打开 Git 项目。'),'muted')
   return
 }
 if(study&&!busy){el(content,'p',tr('独立研究结束后可生成或修订计划。'),'muted');return}
 if(x?.error)el(content,'p',say(x.error),'warn copy')
 if(x?.notice&&['planning','draft'].includes(x.status))el(content,'p',say(x.notice),'warn copy')
 if(x?.status==='running'&&x.quota)el(content,'p',tr(x.quota.source==='reserve'?'额度接近上限，暂不开新任务 · 最迟约 {0} 自动继续（{1}）':'额度耗尽 · 约 {0} 自动继续（{1}）',quotaTime(x.quota.until),quotaWindows[x.quota.window]||tr('额度')),'warn copy')
 if(x?.status==='blocked'&&x.raw)el(content,'p',tr('草案没有通过校验。写下希望怎么调整，圆桌会重新起草。'),'muted copy')
 const buttons=box(head,'row')
 // A finished plan is followed by a new goal, not by changes to what was already carried out.
 const change=()=>{planForm.editing=true;rerender();$('#plan-change').focus()}
 if(!busy&&s&&!planForm.editing&&x!.status!=='draft'&&x!.status!=='done')btn(buttons,tr('提出修改'),change,'line')
 if(!busy&&x?.status!=='done'&&(s||planForm.goal))btn(buttons,tr('改为研究'),async()=>{
   const goal=s?.plan.goal||planForm.goal
   const gen=roomGen
   if(await command('research','read',goal)&&gen===roomGen)navigate(0)
 },'line').disabled=!d.online
 if(busy){
   if(x?.status==='planning')el(content,'p',tr('{0}正在根据你的想法整理目标和计划…',(x.goal?short(x.goal,160)+'\n':'')),'muted copy')
   btn(buttons,tr('停止执行'),()=>confirmAction(tr('停止当前计划？已发出的请求可能继续运行。'),()=>planCommand(d,'plan-stop')),'warn').disabled=!d.online
 }
 const people=(d.peers??[]).filter(p=>!p.paused).length
 if(!busy&&(planForm.editing||!s)){
   const rawVer=x?.version??-1
   const prefill=x?.status==='blocked'&&!!x.raw&&planForm.rawVersion!==rawVer
   if(prefill){
     planForm.rawVersion=rawVer
     if(!planForm.jsonEdited)planForm.json=x.raw!
   }else if(x?.status==='blocked'&&!s&&planForm.rawVersion!==rawVer){
     planForm.rawVersion=rawVer
     planForm.goal||=x.goal??''
   }
   const form=el(content,'section','','box plan-form')
   const repo=d.project?.path||s?.repo||'',editing=planForm.editing||x?.status==='blocked'
   if(!editing)el(form,'p',tr('还没有计划。在「想法」页说说哪里不方便，圆桌会提出目标和计划。'))
   // An empty room forms its team from the first goal, so only a team that is too small needs fixing.
   if(!d.online||people<2&&(editing||!!d.peers?.length))el(form,'p',!d.online?tr('生成和执行计划需要后台在线，请先在右上角启动后台。'):tr('执行与复核需要至少两位已启用的成员，请先在「成员」页启用。'),'warn')
   if(editing){
     // Words are enough to change a draft. Without a draft there is only the goal to try again with.
     const words=!!(s||x?.raw)
     const text=el(form,'textarea','') as HTMLTextAreaElement
     text.id=words?'plan-change':'plan-goal';text.rows=3;text.maxLength=4000
     text.value=words?planForm.change:planForm.goal
     text.placeholder=words&&s?.question?s.question:words?tr('想怎么改？例如：先不做第二个任务，锁定时间改成五分钟。没提到的部分保持不变。'):tr('原始想法。留空则使用最近一轮研究的题目，草案会参考已完成研究的综合报告。')
     text.oninput=()=>{if(words)planForm.change=text.value;else planForm.goal=text.value}
     const actions=box(form,'row wrap')
     btn(actions,tr('重新起草'),()=>{
       const wish=planForm.change.trim()
       if(words&&!wish){note(tr('请写下想怎么改'));text.focus();return}
       return words?savePlan(d,'plan-generate','',wish):savePlan(d,'plan-generate')
     },'primary').disabled=!d.online||people<2||!repo
     if(planForm.editing&&s)btn(actions,tr('取消'),()=>{planForm.editing=false;rerender()},'line')
   }else btn(form,tr('写下想法'),()=>{navigate(0);area.focus()},'primary').style.margin='10px 0'
   advanced(form,repo)
   const paste=el(form,'details') as HTMLDetailsElement
   paste.dataset.key='plan-json'
   paste.open=planForm.jsonEdited
   el(paste,'summary',tr('直接编辑计划 JSON'))
   if(s&&!planForm.jsonEdited)planForm.json=JSON.stringify(s.plan,null,2)
   const json=el(paste,'textarea','','json') as HTMLTextAreaElement
   json.id='plan-json';json.spellcheck=false;json.value=planForm.json
   json.oninput=()=>{planForm.json=json.value;planForm.jsonEdited=true}
   btn(paste,tr('校验并保存为新版本'),()=>{
     if(!planForm.json.trim())throw Error(tr('请先粘贴计划 JSON'))
     return savePlan(d,'plan-draft')
   },'primary').disabled=!d.online||people<2||!repo
 }
 const repairs=s?.repairs??x?.repairs
 // A draft that passed on its first try has nothing to report. Its reasoning moves under 执行细节.
 const clean=!!s&&repairs?.length===1&&!repairs[0].errors.length
 const repairLog=()=>{
   if(!repairs?.length||clean)return
   const log=el(content,'section','','box')
   el(log,'h3',tr('自动修复记录'))
   for(const r of repairs){
     el(log,'div',[r.round?tr('第 {0} 轮',r.round):tr('门禁检查'),r.action,r.reason].filter(Boolean).join(' · '),'copy')
     for(const e of r.errors)el(log,'div',[e.code,e.task,e.detail].filter(Boolean).join(' '),'muted copy')
   }
 }
 if(!s){repairLog();return}
 const revising=planForm.editing&&!busy
 const plan=el(content,'section')
 if(x?.status==='draft'){
   if(x.goal&&x.goal!==s.plan.goal){
     const idea=el(plan,'details');idea.dataset.key='idea'
     el(idea,'summary',tr('最初的想法 · {0}',short(x.goal,60)),'muted')
     el(idea,'p',x.goal,'copy')
   }
   el(plan,'strong',tr('建议目标'))
 }
 el(plan,'h3',s.plan.goal,'copy')
 if(x?.status==='draft'&&s.question)el(plan,'p',s.question,'warn copy')
 // Long constraints must not push the decision off the first screen.
 const limits=s.plan.constraints||''
 if(limits.length>160){
   const all=el(plan,'details');all.dataset.key='constraints'
   el(all,'summary',tr('约束 · {0}',short(limits.replace(/\s+/g,' '),100)),'muted')
   el(all,'div',limits,'muted copy')
 }else if(limits)el(plan,'p',tr('约束 · {0}',limits),'muted copy')
 // What the user decides on comes before how the work is arranged.
 if(x?.status==='done'&&!revising)deliveryView(x,s.plan.goal)
 if(x?.status==='draft'&&!revising){
   const gate=el(content,'section','','box plan-gate')
   if(x.forecast){
     el(gate,'strong',say(x.forecast.text),'copy')
     if(x.forecast.wait)el(gate,'p',tr('额度不足以现在开始，批准后约 {0} 自动开始',quotaTime(x.forecast.wait)),'warn copy')
     if(x.forecast.unknown)el(gate,'p',tr('{0} 的额度读取不到，按充足估算',x.forecast.unknown.join(tr('、'))),'muted copy')
   }
   el(gate,'p',tr(approval),'copy')
   const more=el(gate,'details') as HTMLDetailsElement
   el(more,'summary',tr('更多说明'),'muted');el(more,'p',tr(approvalMore),'copy')
   const actions=box(gate,'row wrap')
   btn(actions,tr('批准并执行 v{0}',x.version),()=>planCommand(d,'plan-approve'),'primary').disabled=!d.online
   btn(actions,s.question?tr('回答或修改'):tr('提出修改'),change,'line').disabled=!d.online
 }
 for(const proposal of x?.proposals??[]){
   const card=el(content,'section','','box')
   el(card,'strong',tr('待修订 · {0} · {1}',proposal.task,proposal.from))
   el(card,'div',proposal.reason,'copy')
   if(proposal.issue)el(card,'div',proposal.issue,'muted copy')
   if(proposal.plan)btn(card,tr('载入修订草案'),()=>revise(s,proposal.plan),'line').disabled=busy
 }
 if(x?.partial&&(x.status==='blocked'||x.status==='cancelled')){
   const partial=el(content,'section','','box')
   const done=x.partialTasks?.length?x.partialTasks:(x.tasks??[]).filter(t=>t.state==='integrated').map(t=>t.id)
   el(partial,'h3',tr('部分交付补丁'),'good')
   if(x.summary)el(partial,'div',x.summary,'copy')
   for(const n of x.gateNotes??[])if(!x.summary?.includes(n))el(partial,'div',n,'copy')
   el(partial,'p',x.partial,'good copy')
   el(partial,'p',tr('{0}可先应用这份补丁，再修订计划；修订后的计划从当时的仓库重新开始。',(done.length?tr('已集成 {0}。',done.join(tr('、'))):'')),'muted copy')
 }
 repairLog()
 const list=el(content,'section'),live=x?.tasks,tasks=live??s.plan.tasks
 const finished=live?.filter(t=>t.state==='integrated').length??0,counted=live?.filter(t=>t.state!=='replaced').length??0
 if(live&&x?.status!=='done'){
   const since=x?.status==='running'&&x.approvedAt?tr('{0} 开始',quotaTime(x.approvedAt)):''
   el(list,'div',[tr('已完成 {0} / {1} 个任务',finished,counted),since,x?.status==='running'?say(x.forecast?.text??''):''].filter(Boolean).join(' · '),'muted')
   el(box(list,'bar'),'i').style.width=(counted?100*finished/counted:0)+'%'
 }
 const waiting=(t:{id:string})=>x?.status==='blocked'&&x.tasks?.find(a=>a.id===t.id)?.decide===true
 let into:HTMLElement=list
 if(x?.status==='done'){
   into=el(list,'details','','box');into.dataset.key='plan-finished'
   el(into,'summary',tr('已完成的任务 · {0}',finished))
 }
 for(const t of [...tasks.filter(waiting),...tasks.filter(t=>!waiting(t))]){
   const r=live?.find(a=>a.id===t.id),deciding=waiting(t)
   const item=box(into,'plan-task')
   el(item,'strong',t.id+' · '+t.title+(r?.parent?tr(' · 拆自 {0}',r.parent):''),'copy')
   if(r)el(item,'div',[planStates[r.state]||r.state,[r.worker,r.reviewer].filter(Boolean).join(' → '),r.commit?.slice(0,10),x?.status==='running'&&r.quota?tr('等待额度'):''].filter(Boolean).join(' · '),r.state==='blocked'?'warn':'good')
   if(r?.error&&!(deciding&&r.error===r.question))el(item,'div',say(r.error),'warn copy')
   if(deciding){
     const card=box(item,'box callout warn')
     el(card,'p',r?.question||tr('需要你决定是否重试该任务。'),'copy')
     const actions=box(card,'row wrap')
     const decide=(choice:'retry'|'drop')=>{
       if(!board?.online||board.plan?.status!=='blocked'||board.plan.version!==x!.version||
          !board.plan.tasks?.some(task=>task.id===t.id&&task.decide===true))return note(tr('计划状态已变化，请刷新'))
       return command('plan-decide','read','',{version:x!.version,task:t.id,choice})
     }
     btn(actions,tr('再试一次'),()=>decide('retry'),'primary').disabled=!d.online
     btn(actions,tr('放弃该任务'),()=>confirmAction(tr('确认放弃任务 {0}？其余任务会继续执行。',t.id),()=>decide('drop')),'line').disabled=!d.online
   }
   // Finished work only needs its title. The requirements stay one click away.
   let detail:HTMLElement=item
   if(r?.state==='integrated'){
     detail=el(item,'details');detail.dataset.key='task:'+t.id
     el(detail,'summary',tr('查看要求'),'muted')
   }
   if(r?.review)el(detail,'div',r.review,'copy')
   el(detail,'div',t.acceptance,'copy')
   if(t.checks?.length){
     el(detail,'div',tr('自动检查'),'muted')
     for(const c of t.checks)el(detail,'div','• '+c.name+(c.expect==='keep'?tr('（保持不变）'):'')+checkStart(c),'copy')
   }
   el(detail,'div',[tr('修改 {0}',t.files.join(tr('、'))),t.inputs.length?tr('参考 {0}',t.inputs.join(tr('、'))):'',t.deps.length?tr('依赖 {0}',t.deps.join(tr('、'))):'',t.owner&&!r?.worker?tr('由 {0} 执行',t.owner):''].filter(Boolean).join(' · '),'muted copy')
   if(t.checks?.length){
     const code=el(detail,'details') as HTMLDetailsElement
     code.dataset.key='checks:'+t.id
     el(code,'summary',tr('查看检查脚本'),'muted')
     for(const c of t.checks){el(code,'div',c.name,'muted copy');el(code,'pre',c.script)}
   }
   if(r?.feedback&&r.state!=='integrated'&&r.state!=='approved'){
     const fb=el(item,'details') as HTMLDetailsElement
     fb.dataset.key='feedback:'+t.id
     el(fb,'summary',tr('最近反馈'))
     el(fb,'pre',r.feedback)
   }
 }
 const inner=el(content,'details','','box') as HTMLDetailsElement
 inner.dataset.key='plan-detail'
 el(inner,'summary',tr('执行细节'))
 el(inner,'div',tr('项目 · {0} · 起点 {1}',s.repo,s.base.slice(0,12)),'muted copy')
 if(s.plan.coordinator)el(inner,'div',tr('协调者 · {0}',s.plan.coordinator),'muted copy')
 if(clean&&repairs![0].reason)el(inner,'div',repairs![0].reason,'muted copy')
 el(inner,'h3',tr('门禁'))
 if(s.gates?.length)for(const g of s.gates)el(inner,'div',[g.required?tr('必需'):tr('可选'),g.name,g.cmd.join(' '),tr('{0} 秒',g.timeout/1000)].join(' · '),'copy')
 else el(inner,'div',s.command.join(' ')||tr('未配置门禁'),'muted copy')
 el(inner,'h3',tr('参与成员'))
 for(const p of s.people)el(inner,'div',[p.who,p.runtime+(p.port?' :'+p.port:''),p.model||tr('默认模型'),say(effortLabel(p.effort)),say(roleNames[p.role as keyof typeof roleNames]||p.role),p.session||''].filter(Boolean).join(' · '),'muted')
 if(x?.messages?.length){
   el(inner,'h3',tr('执行交流 · 最近 {0} 条',Math.min(10,x.messages.length)))
   for(const m of x.messages.slice(-10))el(inner,'div',tr('{0} · {1} → {2} · {3}　{4}',m.task,say(m.from),say(m.to),say(m.kind),m.body),'copy divider')
 }
 if(x?.dir)el(inner,'p',tr('运行目录 · {0}',x.dir),'muted copy')
 if(x?.patch)el(inner,'p',tr('交付补丁 · {0}',x.patch),'muted copy')
}
function revise(spec:NonNullable<NonNullable<Room['plan']>['spec']>,proposal?:unknown){
 planForm={...planForm,editing:true,json:JSON.stringify(proposal??spec.plan,null,2),test:'',jsonEdited:proposal!==undefined}
 rerender()
}
const kit={setPref,el,box,btn,confirm:confirmAction,rerender:()=>rerender(),note,command:(action:string,member='',extra:Record<string,unknown>={})=>command(action,'read','',extra,member)}
function tasksView(d:Room,blocked:boolean){
 if(!d.tasks.length)el(content,'p',tr('没有任务。可在下方发布，也可从讨论开始。'),'muted')
 for(const t of d.tasks){
   const done=t.state==='done',r=done?el(content,'details','','divider'):box(content,'divider')
   if(done){
     r.dataset.key='board:'+t.id
     el(r,'summary',tr('#{0} 完成 · {1}',t.id,short(t.title.replace(/\s+/g,' '),80)),'muted')
   }
   el(r,'small','#'+t.id+'  ·  '+(states[t.state]||t.state)+'  ·  '+(t.owner===USER?say(USER):t.owner||tr('待分配')))
   const title=el(r,'h3',t.title,'copy')
   if(t.titleDetail)fullText(r,title,t.titleDetail)
   if(t.result){
     const result=el(r,'div',t.result,'copy')
     if(t.resultDetail)fullText(r,result,t.resultDetail)
   }
   const ops=blocked?[]:[
     ...(t.state==='open'?['claim']:t.state==='working'&&t.owner===USER?['submit','release']:t.state==='review'&&t.owner!==USER?['approve','reject']:[]),
     ...((t.state==='working'&&t.owner!==USER)||t.state==='review'?['reclaim']:[]),
     ...(t.state!=='done'?['close']:[])
   ]
   // A form or confirmation whose action no longer applies, such as after the task moved on, is not shown.
   const form=taskForm?.id===t.id&&ops.includes(taskForm.op)?taskForm:null
   const confirm=!form&&taskConfirm?.id===t.id&&ops.includes(taskConfirm.op)?taskConfirm:null
   if(form){
     const box_=box(r,'taskForm')
     const input=el(box_,'textarea','') as HTMLTextAreaElement
     input.id='task-note';input.maxLength=4000;input.rows=3;input.value=form.text
     input.placeholder=form.op==='submit'?tr('提交证据：完成了什么，如何验证'):tr('需要修改的原因')
     input.oninput=()=>{form.text=input.value}
     const row=box(box_,'row wrap')
     btn(row,form.op==='submit'?tr('确认提交'):tr('退回修改'),async()=>{
       if(!form.text.trim())throw Error(tr('请填写内容'))
       const gen=roomGen
       if(await command('',form.op,form.text.trim(),{id:t.id})&&gen===roomGen){taskForm=null;rerender()}
     },'primary')
     btn(row,tr('取消'),()=>{taskForm=null;rerender()},'line')
   }else if(confirm){
     const box_=box(r,'task-confirm')
     el(box_,'div',confirm.op==='reclaim'?tr('确认收回任务 #{0}？任务将恢复为待领取，原负责人不再拥有此任务。',t.id):tr('确认关闭任务 #{0}？关闭后任务标记为已完成。',t.id),'copy')
     const row=box(box_,'row wrap')
     btn(row,tr('确认'),async()=>{
       const gen=roomGen
       if(await command('',confirm.op,'',{id:t.id})&&gen===roomGen){taskConfirm=null;rerender()}
     },'primary')
     btn(row,tr('取消'),()=>{taskConfirm=null;rerender()},'line')
   }else if(ops.length){
     const row=box(r,'row wrap')
     for(const op of ops)btn(row,taskOps[op],()=>{
       if(op==='submit'||op==='reject'){taskConfirm=null;taskForm={id:t.id,op,text:''};rerender();$('#task-note').focus();return}
       if(op==='reclaim'||op==='close'){taskForm=null;taskConfirm={id:t.id,op};rerender();return}
       return command('',op,'',{id:t.id})
     },op==='approve'||op==='claim'?'primary':'line')
   }
 }
}
// Render a small, deliberately non-interactive Markdown subset. Never turn
// model HTML, images or links into executable or network-capable elements.
function reportBody(parent:HTMLElement,body:string){
 const article=el(parent,'article','','report')
 function equation(p:HTMLElement,source:string,display:boolean){
   const width=source.startsWith('$')&&!display?1:2
   const tex=source.slice(width,-width).trim()
   if(!tex||tex.length>8192){p.append(source);return}
   const span=document.createElement('span')
   if(display)span.className='equation'
   try{
     temml.render(tex,span,{displayMode:display,trust:false,throwOnError:true,maxExpand:500,maxSize:[10,100]})
     if(span.querySelector('a,img,[href],[src]')){p.append(source);return}
     span.title=source
     p.append(span)
   }catch{p.append(source)}
 }
 function inline(p:HTMLElement,line:string){
   const tokens=/\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|\\[$\\]|\$\$.+?\$\$|\\\(.+?\\\)|\\\[.+?\\\]|\$(?![\s$])(?:\\.|[^$\\\n])+(?<!\s)\$(?![\d$])/g
   let offset=0
   for(const match of line.matchAll(tokens)){
     const token=match[0]
     p.append(line.slice(offset,match.index))
     if(token.startsWith('**'))inline(el(p,'strong'),token.slice(2,-2))
     else if(token.startsWith('\x60'))el(p,'code',token.slice(1,-1))
     else if(token==='\\$'||token==='\\\\')p.append(token.slice(1))
     else equation(p,token,token.startsWith('$$')||token.startsWith('\\['))
     offset=match.index!+token.length
   }
   p.append(line.slice(offset))
 }
 const lines=body.split(/\r?\n/)
 const cells=(v:string)=>v.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim())
 let pre:HTMLElement|undefined, list:HTMLElement|undefined
 for(let i=0;i<lines.length;i++){
   const line=lines[i]
   if(/^\s*\x60{3}/.test(line)){pre=pre?undefined:el(article,'pre');list=undefined;continue}
   if(pre){pre.append(document.createTextNode(line+'\n'));continue}
   const opener=line.trim()
   if(opener==='$$'||opener==='\\['){
     const close=opener==='$$'?'$$':'\\]'
     let end=i+1
     while(end<lines.length&&lines[end].trim()!==close&&!/^\s*\x60{3}/.test(lines[end]))end++
     if(lines[end]?.trim()===close){
       list=undefined
       equation(el(article,'p'),lines.slice(i,end+1).join('\n').trim(),true)
       i=end
       continue
     }
   }
   const bullet=/^\s*([-*+]|\d+[.)])\s+(.+)$/.exec(line)
   if(bullet){
     const tag=/\d/.test(bullet[1])?'ol':'ul'
     if(list?.localName!==tag)list=el(article,tag)
     if(tag==='ol')el(list,'li').setAttribute('value',String(parseInt(bullet[1],10)))
     inline(tag==='ol'?list.lastElementChild as HTMLElement:el(list,'li'),bullet[2])
     continue
   }
   list=undefined
   if(line.includes('|')&&lines[i+1]?.includes('|')&&cells(lines[i+1]).every(x=>/^:?-{3,}:?$/.test(x))){
     const table=el(box(article,'matrix'),'table')
     const add=(line:string,tag:string)=>{
       const tr=el(table,'tr')
       for(const value of cells(line))inline(el(tr,tag),value)
     }
     add(line,'th');i++
     while(lines[i+1]?.includes('|'))add(lines[++i],'td')
     continue
   }
   if(!line.trim())continue
   if(/^---+$/.test(line.trim())){el(article,'hr');continue}
   const h=/^(#{1,6})\s+(.+)$/.exec(line)
   if(h)inline(el(article,h[1].length<=2?'h2':'h3'),h[2])
   else inline(el(article,line.startsWith('> ')?'blockquote':'p'),line.replace(/^> /,''))
 }
}
function reuse(question:string){
 continuation=undefined
 if(tab!==0)navigate(0)
 rerender();area.value=question;area.focus();fit()
}
function reports(parent:HTMLElement,id:string,available:string[],next?:(row:HTMLElement)=>void){
 if(!available.length)return
 const chosen=available.includes(report)?report:available.at(-1)!
 const source=history.find(x=>x.round===id)?.source??(id===board?.study?.round?board.study.source:undefined)
 if(source)btn(parent,tr('来源 · {0}',originText(source)),()=>focusReport(source.round,source.phase),'line')
 const bar=box(parent,'row wrap tabs')
 for(const phase of available)btn(bar,phases[phase],()=>{report=phase;rerender()},phase===chosen?'sel':'')
 const save=async()=>{
   const r=room,current=ticket('export'),parts=['# '+(history.find(h=>h.round===id)?.question??board?.study?.question??'Roundtable')]
   if(source)parts.push(tr('来源 · {0} · {1}',originText(source),source.round))
   for(const phase of available){
     const x=await bridge.request('report',{room:r,round:id,phase}).catch(e=>{if(current())note(errorText(e))})
     if(!current()||!x)return
     parts.push('## '+phases[phase],...x.documents.map(d=>'### '+d.label+' · '+d.who+'\n\n'+d.body))
   }
   await orca.files!.saveAs({suggestedName:'Roundtable-'+id.slice(0,8)+'.md',mimeType:'text/markdown',data:parts.join('\n\n')})
 }
 const key=id+chosen,docs=cache.get(key)
 const tools=box(parent,'row wrap')
 tools.style.marginBottom='16px'
 // A stage that is still running cannot be continued from.
 const idle=!board?.study||['done','cancelled'].includes(board.study.phase)
 if(docs?.length&&idle){
   next?.(tools)
   btn(tools,tr('追问'),()=>startFrom({round:id,phase:chosen,kind:'ask'}),'line')
 }
 if(docs?.length){
   const more=el(tools,'details','','more');more.dataset.key='report-more'
   el(more,'summary',tr('更多'))
   const row=box(more,'row wrap')
   if(idle)for(const kind of ['experiment','review','revise'] as const)btn(row,intents[kind],()=>startFrom({round:id,phase:chosen,kind}),'line')
   if(idle)btn(row,tr('复用题目'),()=>reuse(history.find(h=>h.round===id)?.question??board?.study?.question??''),'line')
   if(orca.files)btn(row,tr('导出 Markdown'),save,'line')
 }
 if(!docs){
   el(parent,'p',tr('正在读取已公开的报告…'),'muted')
   const current=ticket('report'),target=room
   void bridge.request('report',{room:target,round:id,phase:chosen}).then(x=>{
     if(!current())return
     cache.set(key,x.documents);rerender()
   }).catch(e=>{if(current()){signature='';note(errorText(e))}})
   return
 }
 for(const d of docs){
   if(docs.length===1){el(parent,'small',tr('由 {0} 撰写',d.who));reportBody(parent,d.body);continue}
   const item=el(parent,'details','','divider') as HTMLDetailsElement
   el(item,'summary',d.label+' · '+d.who)
   reportBody(item,d.body)
 }
}
function studyView(d:Room){
 const s=d.study
 const waitingPlan=badge(d.plan)
 if(waitingPlan){
   const card=box(content,'box callout row spread'+(d.plan!.status==='blocked'?' warn':''))
   card.style.marginBottom='20px'
   el(card,'span',tr('计划 v{0} {1}{2}',d.plan!.version,waitingPlan,(d.plan!.spec?' · '+short(d.plan!.spec.plan.goal,70):'')),'copy')
   btn(card,d.plan!.status==='done'?tr('查看交付'):tr('查看计划'),()=>navigate(3),['draft','blocked','done'].includes(d.plan!.status)?'primary':'line')
 }
 if(!s){
   const empty=box(content,'empty')
   el(empty,'h2',tr('有什么想法？'))
   el(empty,'p',tr('可以只说一个困扰。圆桌会提出想改善什么、怎么做、怎样算完成。你可以继续修改，确认后再执行。'))
   for(const topic of d.project?[tr('第一次打开这个项目，我不知道该从哪里开始。'),tr('说明主要模块如何配合，指出最值得先改进的一处。'),tr('给缺少测试的关键功能补上测试。')]:[tr('比较两个设计方案的限制、实现成本和验收标准。'),tr('检查研究计划中的对照组、统计假设和潜在混杂因素。'),tr('审查所附材料中证据最薄弱的三个结论。')]){
     btn(empty,topic,()=>{area.value=topic;area.focus()},'line')
   }
   return
 }
 const running=!['done','cancelled'].includes(s.phase)
 const top=el(content,'section')
 const question=el(top,'details') as HTMLDetailsElement
 const summary=el(question,'summary',short(s.question,160),'copy')
 summary.style.fontWeight='600';summary.style.fontSize='17px'
 if(s.question.length>160)el(question,'div',s.question,'copy')
 else question.replaceWith(summary)
 el(top,'div',[phases[s.phase]+(running&&s.total?tr(' {0} / {1} 已交',s.submitted,s.total):''),
   s.calls===undefined?tr('历史研究'):tr('{0} · {1} 次调用',time(s.elapsed),s.calls),s.workflow?tr('工作流 {0}',say(s.workflow.name)):'',say(s.staffing??'')].filter(Boolean).join(' · '),'muted')
 if(s.materialNames?.length)el(top,'small',tr('本轮材料 · {0}',s.materialNames.join(tr('、'))),'muted')
 if(running){
   const quick=s.workflow?.mode==='quick',track=box(top,'stages')
   if(quick)track.style.gridTemplateColumns='repeat(2,1fr)'
   for(const phase of quick?['answer','summary']:['answer','review','verify','summary']){
     const published=s.revealed.includes(phase),current=phase===s.phase
     const entry=s.progress?.find(x=>x.phase===phase)
     const part=box(track,'stage'+(published||current?' good':''))
     el(part,'strong',phases[phase])
     el(part,'small',published?(entry?time(entry.seconds):tr('已公开')):current?tr('进行中'):phase==='verify'&&s.phase==='summary'?tr('无需复核'):tr('等待'))
   }
   const panel=box(top,'box')
   for(const m of s.status){
     const row=box(panel,'row spread wrap divider')
     el(row,'span',m.who)
     el(row,'span',[say(m.state),say(m.reason??''),m.retryIn?tr('{0}秒后',m.retryIn):'',m.attempts?(m.attempts>1?tr('第 {0} 次 · ',m.attempts):'')+time(m.elapsed):'',m.clipped?tr('{0} 份节选',m.clipped):''].filter(Boolean).join(' · '),m.reason?'warn':'muted')
     if(m.state==='需重试'&&d.online){
       btn(row,tr('重试'),()=>command('retry-research','read','',{round:s.round},m.who),'line')
       if(s.phase!=='summary'&&(s.total??0)>2)btn(row,tr('跳过'),()=>confirmAction(tr('本轮后续阶段将不再包含 {0}，报告将标注缺席。',m.who),()=>command('skip-research','read','',{round:s.round},m.who)),'warn')
     }
   }
   btn(top,tr('取消研究'),()=>confirmAction(tr('取消本轮并丢弃未公开稿件？已发送的请求可能继续运行。'),()=>command('cancel-research','read','',{round:s.round},'')),'warn')
   reports(content,s.round,s.revealed)
   return
 }
 const next=(row:HTMLElement)=>{
   btn(row,tr('据此生成计划'),()=>generateGoal(d,s.question),d.project&&!badge(d.plan)?'primary':'line').disabled=!d.online||['planning','running'].includes(d.plan?.status??'')
 }
 if(s.revealed.length)reports(content,s.round,s.revealed,next)
 else{const row=box(content,'row wrap');next(row);btn(row,tr('复用题目'),()=>reuse(s.question),'line')}
}
function paint(){
 const d=board
 if(!d)return
 const members=d.peers??[],enabled=members.filter(p=>!p.paused),n=seats().length
 missing=rosterLock?[...rosterLock].filter(name=>!members.some(p=>p.who===name)):[]
 const active=!!d.study&&!['done','cancelled'].includes(d.study.phase)
 const blocked=active||['running','planning'].includes(d.plan?.status??'')
 const sig=JSON.stringify([tab,d.cursor,d.online,d.permission,d.edits?.map(e=>e.id),d.project?.path,d.project?.name,picker.selectedOptions[0]?.text,d.projectRead,d.study,d.plan?.status,d.plan?.version,d.plan?.branch?.state,tab===3?d.plan:null,tab===5?[d.peers,d.former,d.legacyService,d.oldReplyLimit]:null,d.tasks,members.map(p=>[p.who,p.model,p.state,p.credit,p.paused]),all.checked])
 if(sig===signature)return
 signature=sig
 heading()
 const state=$('#state')
 state.replaceChildren();el(state,'i',d.online?'●':'○',d.online?'on':'off');state.append(d.online?tr(' 在线'):tr(' 离线'))
 const rootPath=/^(?:[A-Za-z]:)?[\\/]$/.test(d.project?.path??''),stale=!!d.online&&!d.projectRead
 $('#access').hidden=!d.project
 permissionSelect.value=d.permission??'read'
 permissionSelect.disabled=blocked||rootPath||stale
 const permKey=d.permission==='full'||d.permission==='workspace'?d.permission:'read',noteEl=$('#permission-note'),noteText=rootPath?tr('不支持系统根目录'):stale?tr('请停止所有房间并重启新版后台。'):accessNote[permKey];$('#access').className='perm-'+permKey;noteEl.textContent=noteText;noteEl.title=rootPath||stale?noteText:access[permKey]
 $('#permission-note').className=rootPath||stale?'warn':''
 const alert=$('#edit-alert')
 alert.hidden=!d.edits?.length
 alert.textContent=tr('{0} 项编辑待审批 ↓',(d.edits?.length??0))
 const nav=$('nav');nav.replaceChildren()
 for(const i of railOrder){
   const b=btn(nav,'',()=>navigate(i),i===tab?'sel':''),open=d.tasks.filter(t=>t.state!=='done').length,plan=badge(d.plan)
   el(b,'i',['◎','≡','☑','◫','◷','◉'][i]);el(b,'span',tabs[i])
   if(i===2&&open)el(b,'small',String(open))
   if(i===0&&active)el(b,'small',tr('进行中'),'good')
   if(i===3&&plan)el(b,'small',plan,['draft','blocked','done'].includes(d.plan!.status)?'warn':'good')
 }
 const roster=$('#roster');roster.replaceChildren()
 el(roster,'div',tr('团队     {0} / {1} 已启用',enabled.length,members.length),'caption')
 for(const m of members){
   const r=box(roster,'row seat'+(m.paused?' off':''))
   r.onclick=()=>navigate(5)
   el(r,'span',(m.who.split('-').at(-1)||m.who).slice(0,1).toUpperCase(),'avatar')
   const desc=box(r,'grow')
   el(desc,'div',m.who,'cut').title=m.who
   const status=active?d.study?.status.find(v=>v.who===m.who)?.state:null
   const meta=(m.model||m.runtime)+' · '+(m.paused?tr('暂停'):say(status||m.state))
   el(desc,'div',meta,'muted cut').title=meta
 }
 if(!members.length)el(roster,'p',tr('还没有团队。写下想法后点「开始」会自动组队，也可在「成员」页手动添加。'),'muted')
 $('#start').hidden=!!d.online
 $('footer').hidden=false;fit()
 $('#compose').hidden=blocked||tab>=3
 $('#tools').hidden=$('#attached').hidden=tab!==0
 $('#setup').hidden=tab!==0||!optionsOpen
 const custom=[flow.value?say(currentFlow()?.name??tr('新工作流')):'',chosen()?tr('{0} 人',n):'',budget.value!=='0'?budget.value+' KiB':''].filter(Boolean)
 $('#options').textContent=[tr('设置'),...custom].join(' · ')
 $('#options').setAttribute('aria-expanded',String(optionsOpen))
 $('#count').textContent=chosen()?tr('本轮成员 · {0} 人',n):tr('本轮成员 · 自动选择')
 const names=$('#names');names.replaceChildren()
 for(const m of members){
   const label=el(names,'label','','row')
   const check=el(label,'input') as HTMLInputElement
   check.type='checkbox';check.disabled=!!m.paused&&!all.checked
   check.checked=!check.disabled&&included(m.who)
   check.onchange=()=>{
     if(rosterLock){
       for(const name of missing)rosterLock.delete(name)
       if(check.checked)rosterLock.add(m.who);else rosterLock.delete(m.who)
     }else if(check.checked)excluded.delete(m.who)
     else excluded.add(m.who)
     rerender()
   }
   label.append(m.who+(m.paused?tr('（暂停）'):''))
 }
 $('#allLabel').hidden=enabled.length===members.length
 renderFlow(n);sourceBar()
 const actions=$('#actions');actions.replaceChildren()
 area.placeholder=[continuation?(continuation.kind==='ask'?tr('输入针对上轮材料的问题…'):tr('补充{0}要求（可选）…',intents[continuation.kind])):flow.value?tr('补充本轮研究对象或要求（可选）…'):tr('说说你的想法，或者哪里让你觉得不方便…'),tr('向团队发言，@ 可指定成员'),tr('输入任务说明…')][tab]||''
 if(tab===0){
   btn(actions,tr('开始'),startGoal,'primary').disabled=reading||!d.online||(members.length?n<2:!!flow.value||materials.length>0||!!continuation)||!!missing.length||materials.length<Number(field('min').value)
   advanced($('#setup'),d.project?.path??'')
 }
 else if(tab<=2)btn(actions,tab===1?tr('发送讨论'):tr('发布任务'),()=>post(tab===1?'say':'task'),'primary').disabled=!d.online
 const count=(least:number,most:number)=>mode.value==='quick'?[least+1,most+1]:mode.value==='full'?[3*least+1,3*most+1]:[2*least+1,3*most+1]
 const estimate=[...new Set(chosen()?count(n,n):count(2,Math.min(3,n)))].join('–')
 $('#hint').textContent=blocked?tr('当前工作进行中，切换页面不会中止调度。'):tab===0?!members.length?tr('开始后先用本机已登录的模型自动组队。'):n<2?tr('独立研究至少需要两位成员。'):tr('预计 {0} 次模型调用，重试另计。目标和材料会发送给所选模型的供应商。',estimate):tab===1?tr('圆桌会选择合适的成员回应。写 @成员名 指定，写「大家」请全员回应。⌘ / Ctrl + Enter 发送'):tab<3?tr('⌘ / Ctrl + Enter 发送'):''
 const opened=Array.from(content.querySelectorAll('details')).filter(e=>e.open).map(e=>e.dataset.key||e.querySelector('summary')?.textContent)
 // Repaints replace the content. Keep the cursor in whichever note or form field had it.
 const focused=document.activeElement
 const typing=focused&&content.contains(focused)&&focused.id&&(focused instanceof HTMLTextAreaElement||focused instanceof HTMLInputElement||focused instanceof HTMLSelectElement)?focused:null
 const caret=typing?{id:typing.id,start:'selectionStart' in typing?typing.selectionStart:null,end:'selectionEnd' in typing?typing.selectionEnd:null,scroll:typing.scrollTop}:null
 const scroller=$('.scroll'),scrolled=scroller.scrollTop
 // Discussion reads downwards, so stay at the newest message unless the user scrolled up.
 const follow=tab===1&&(talkEnd||scroller.scrollHeight-scrolled-scroller.clientHeight<40)
 content.replaceChildren()
 editsView(d,blocked)
 if(tab===0)studyView(d)
 if(tab===1){
   if(!d.events.length)el(content,'p',tr('还没有讨论。'),'muted')
   for(const e of d.events){
     const mine=e.who===USER,row=box(content,'divider talk'+(mine?' mine':'')),h=box(row,'row spread')
     const kind=e.op==='say'?'':phases[e.op]||({task:tr('任务'),question:tr('题目'),close:tr('关闭')} as Record<string,string>)[e.op]||taskOps[e.op]||e.op
     // Published drafts start with their anonymous label, which would hide a Markdown heading.
     const label=phases[e.op]?/^([A-Z]) · /.exec(e.body)?.[1]:''
     el(h,'strong',(mine?say(USER):e.who)+(kind?'  ·  '+kind:'')+(label?' '+label:''))
     el(h,'small',localTime(e.at))
     const body=el(row,'div','','copy')
     const show=(text:string)=>{
       body.textContent=''
       if(mine)body.textContent=text
       else{body.className='';reportBody(body,text)}
     }
     show(label?e.body.slice(4):e.body)
     if(e.detail)fullText(row,body,e.detail,show)
   }
   if(!blocked)for(const p of members)if(p.state==='工作中')el(content,'p',tr('{0} 正在回复…',p.who),'muted')
 }
 if(tab===2)tasksView(d,blocked)
 if(tab===3)planView(d,active)
 if(tab===5)membersView(content,d,blocked)
 if(tab===4){
   const item=history.find(x=>x.round===historyRound)
   if(!history.length)el(content,'p',tr('当前房间暂无已公开研究。'),'muted')
   if(item){
     const bar=box(content,'row spread')
     btn(bar,tr('‹ 全部研究'),()=>{historyRound='';rerender()})
     for(const child of history.filter(x=>x.source?.round===item.round)){
       btn(content,tr('后续 · {0} · {1} →',intents[child.source!.kind],child.round.slice(0,8)),()=>focusReport(child.round),'line')
     }
     el(content,'p',item.question,'copy divider');reports(content,item.round,item.phases)
   }else for(const h of history){
     const r=box(content,'divider')
     el(r,'p',short(h.question.replace(/\s+/g,' '),160),'copy')
     const row=box(r,'row wrap')
     btn(row,tr('查看报告'),()=>{historyRound=h.round;report='';rerender()},'line')
     if(h.source)btn(row,tr('来源 · {0}',originText(h.source)),()=>focusReport(h.source!.round,h.source!.phase))
     if(!h.phases.includes('summary'))el(row,'small',tr('没有综合报告，停在{0}',phases[h.phases.at(-1)??'answer']))
   }
 }
 for(const item of Array.from(content.querySelectorAll('details')))if(opened.includes(item.dataset.key||item.querySelector('summary')?.textContent))item.open=true
 const field_=caret&&document.getElementById(caret.id)
 if(caret&&field_){
   field_.focus({preventScroll:true})
   if((field_ instanceof HTMLTextAreaElement||field_ instanceof HTMLInputElement)&&caret.start!==null&&caret.end!==null)try{field_.setSelectionRange(caret.start,caret.end)}catch{}
   field_.scrollTop=caret.scroll
   scroller.scrollTop=scrolled
 }
 if(follow)scroller.scrollTop=scroller.scrollHeight
 talkEnd=false
}
$('#options').onclick=()=>{optionsOpen=!optionsOpen;rerender()}
budget.onchange=()=>rerender()
$('#start').onclick=guard(()=>command('service-start'))
$('#refresh').onclick=()=>refresh(true)
all.onchange=rerender
picker.onchange=guard(async()=>{
 const id=picker.value
 if(id!=='+'){navGen++;commit(id,true);return}
 heading();$('#switch').hidden=false;$('#path').focus()
 $<HTMLInputElement>('#room-name').value=room
 const current=ticket('recent')
 try{
   const x=await bridge.request('project',{mode:'list'})
   if(!current()||$('#switch').hidden)return
   const recent=$('#recent');recent.replaceChildren()
   for(const path of [...new Set([x.current,...(x.paths??[])].filter((v):v is string=>!!v))])recent.append(new Option(path,path))
 }catch(e){if(current()&&!$('#switch').hidden)note(errorText(e))}
})
function openProject(mode:string,path='',name=''){
 return request(name||null,{mode,path,room:name})
}
const pathValue=()=>$<HTMLInputElement>('#path').value.trim()
$('#browse').onclick=guard(async()=>{
 const current=ticket('browse')
 try{
   const x=await bridge.request('project',{mode:'browse',path:pathValue(),room:''})
   if(current()&&!$('#switch').hidden&&x.path)$<HTMLInputElement>('#path').value=x.path
 }catch(e){if(current()&&!$('#switch').hidden)note(errorText(e))}
})
$('#folder').onclick=guard(()=>openProject('folder',pathValue()))
$('#create').onclick=guard(()=>openProject('create',pathValue()))
$('#enter').onclick=guard(()=>openProject('room','',$<HTMLInputElement>('#room-name').value.trim()))
$('#none').onclick=guard(()=>openProject('none'))
$('#close-switch').onclick=()=>{$('#switch').hidden=true}
$('#open').onclick=guard(()=>openProject('open',pathValue()))
foot.addEventListener('focusin',fit);foot.addEventListener('focusout',()=>setTimeout(fit));area.oninput=fit;area.onkeydown=e=>{
 if(!e.isComposing&&(e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!$('#compose').hidden){e.preventDefault();void guard(()=>tab===0?startGoal():post(['','say','task'][tab]))()}
}
// Language, font and text size. The rail and the 成员 page offer the same choices.
function showPrefs(){
 applyPrefs()
 for(const item of fixed)item.apply()
 for(const [key,select] of [['locale','#pref-locale'],['font','#pref-font'],['scale','#pref-scale']] as const){
   const list=$<HTMLSelectElement>(select)
   list.replaceChildren(...prefOptions(key).map(o=>new Option(o.label,o.value)))
   list.value=prefs[key]
 }
 showFlows(templates,flow.value);renderFiles()
 if(board)rerender()
 else heading()
}
async function setPref(key:'locale'|'font'|'scale',value:string){
 Object.assign(prefs,{[key]:value})
 note();showPrefs()
 await window.orca.storage.set({locale:LOCALE_KEY,font:FONT_KEY,scale:SCALE_KEY}[key],value)
}
$('#pref-locale').onchange=guard(()=>setPref('locale',$<HTMLSelectElement>('#pref-locale').value))
$('#pref-font').onchange=guard(()=>setPref('font',$<HTMLSelectElement>('#pref-font').value))
$('#pref-scale').onchange=guard(()=>setPref('scale',$<HTMLSelectElement>('#pref-scale').value))
async function readPrefs(){
 const before=JSON.stringify(prefs)
 await loadPrefs(window.orca.storage)
 return before!==JSON.stringify(prefs)
}
// Another window of the same plugin may change them.
window.orca.storage.onDidChange(({key})=>{if([LOCALE_KEY,FONT_KEY,SCALE_KEY].includes(key))void readPrefs().then(changed=>{if(changed)showPrefs()})})
bridge.on('studio.open',({room:id})=>{void request(id)})
setInterval(()=>{if(!document.hidden)refresh()},4000)
void readPrefs().catch(()=>{}).then(()=>{showPrefs();return request(null,undefined,true)})
