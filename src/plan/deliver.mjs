import {execFile} from 'node:child_process'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {resolveCommand,searchPath,withEnv} from '../platform.mjs'

const execute=promisify(execFile)
const firstLine=(text,limit)=>{
 const line=Array.from(text.split(/[\r\n]/,1)[0])
 return line.length>limit?line.slice(0,limit-1).join('')+'…':line.join('')
}

function gitIn(repo){
 const path=searchPath()
 const env=withEnv(process.env,{PATH:path,GIT_TERMINAL_PROMPT:'0',
   GIT_DIR:undefined,GIT_WORK_TREE:undefined,GIT_INDEX_FILE:undefined,GIT_COMMON_DIR:undefined,
   GIT_OBJECT_DIRECTORY:undefined,GIT_ALTERNATE_OBJECT_DIRECTORIES:undefined,GIT_NAMESPACE:undefined,
   GIT_AUTHOR_NAME:undefined,GIT_AUTHOR_EMAIL:undefined,GIT_COMMITTER_NAME:undefined,GIT_COMMITTER_EMAIL:undefined})
 return async(...args)=>{
   const [file,argv]=resolveCommand('git',args,path)
   const {stdout}=await execute(file,argv,{cwd:repo,env,windowsHide:true,timeout:120000,maxBuffer:32*1024*1024})
   return stdout.trim()
 }
}

// A squash merge leaves no ancestry, and a delivery amended while merging no longer matches as a patch.
// Amending, cherry-picking and rebasing all keep the author time, so that is compared next. A squash
// keeps nothing but the content, which later work may have replaced, so the history is searched last.
async function branchState(git,{name,commit},base,files){
 const ok=(...args)=>git(...args).then(()=>true,()=>false)
 if(await ok('diff','--quiet',commit,'HEAD','--',...files.map(f=>':(top,literal)'+f))||await ok('merge-base','--is-ancestor',commit,'HEAD'))return 'merged'
 const at=await git('show','-s','--format=%at',commit)
 if((await git('log','--format=%at',base+'..HEAD')).split('\n').includes(at))return 'merged'
 const paths=files.map(f=>':(top,literal)'+f)
 for(const id of (await git('log','-n','100','--format=%H',base+'..HEAD','--',...paths)).split('\n').filter(Boolean)){
   if(await ok('diff','--quiet',commit,id,'--',...paths))return 'merged'
 }
 return branchLeft(git,name)
}
const branchLeft=(git,name)=>git('show-ref','--verify','--quiet','refs/heads/'+name).then(()=>'open',()=>'deleted')
// What the page shows about a delivery: whether it is in the current code, what it changes, and the
// branch a click could fast-forward. Only new commits can merge a delivery or undo a merge.
const seen=new Map()
export async function deliveryState(run,ttl=10000){
 const {branch,status,spec}=run??{}
 if(status!=='done'||!branch?.commit)return
 const id=spec.repo+'\0'+branch.commit,old=seen.get(id)
 if(old&&Date.now()-old.at<ttl)return old
 try{
   const git=gitIn(spec.repo)
   const files=old?.files??(await git('diff','--numstat','--no-renames','-z',spec.base,branch.commit)).split('\0').filter(Boolean).map(line=>{
     const [added,removed,...path]=line.split('\t')
     return {path:path.join('\t'),added:Number(added)||0,removed:Number(removed)||0}
   })
   const head=await git('rev-parse','HEAD')
   const state=old?.head!==head?await branchState(git,branch,spec.base,files.map(f=>f.path))
     :old.state==='merged'?'merged':await branchLeft(git,branch.name)
   const target=state==='open'?await mergeTarget(run).then(t=>t.ref,()=>undefined):undefined
   const found={files,head,state,target,at:Date.now()}
   if(seen.size>50)seen.clear()
   seen.set(id,found)
   return found
 }catch{}
}

const planStates={draft:'待批准',running:'执行中',blocked:'受阻',cancelled:'已停止',done:'已交付'}
// What a member needs to discuss the room's latest plan. Delivered work sits on its own branch, so a
// member reading the working directory would otherwise see only the old code.
export async function planContext(run,limit=12000){
 if(!run?.spec||!planStates[run.status])return
 const about={version:run.version,state:planStates[run.status],goal:run.spec.plan.goal,...(run.error?{error:run.error}:{})}
 const {name,commit}=run.branch??{}
 if(run.status!=='done'||!commit){
   const delivered=await unmerged(run,limit)
   return delivered?{...about,delivered}:about
 }
 try{
   const git=gitIn(run.spec.repo),base=run.spec.base
   const files=(await git('diff','--name-only','-z',base,commit)).split('\0').filter(Boolean)
   const state=await branchState(git,run.branch,base,files)
   if(state==='merged')return {...about,branch:name,files,note:'改动已合入当前代码。'}
   if(state==='deleted')return {...about,note:'交付分支 '+name+' 已删除，改动没有合入。'}
   const diff=Array.from(await git('diff','--no-color','--no-ext-diff','--no-textconv',base,commit))
   return {...about,branch:name,files,note:'改动只在分支 '+name+' 上，尚未合入工作目录。工作目录里仍是旧代码，讨论这次交付时以 diff 为准。',
     diff:diff.length>limit?diff.slice(0,limit).join('')+'\n…[其余改动已省略]':diff.join('')}
 }catch{return about}
}

// The latest delivery the user has not merged yet, also from before the current draft.
export async function unmerged(run,limit){
 const last=run?.status==='done'&&run.branch?run:run?.previous
 const found=last&&await planContext(last,limit)
 return found?.diff?found:undefined
}
// Enough of a delivered plan for later plans in the room to recognise its branch.
export function deliveryRecord(run){
 if(!run?.branch)return run?.previous
 const {version,branch,spec:{repo,base,plan:{goal}}}=run
 return {version,status:'done',branch,spec:{repo,base,plan:{goal}}}
}

export async function deliverBranch(run){
 const {head,spec,version}=run
 if(run.branch||!head||head===spec.base)return
 let reason='无法从集成仓库获取交付提交'
 try{
   const git=gitIn(spec.repo)
   await git('fetch','--no-tags','-q','--no-recurse-submodules',join(run.dir,'integration'),'integration')
   reason='集成分支与计划记录的提交不一致'
   if(await git('rev-parse','--verify','FETCH_HEAD')!==head)throw Error(reason)

   reason='无法读取项目仓库的提交身份'
   const identity=[]
   for(const key of ['user.name','user.email']){
     const value=await git('config','--get',key).catch(e=>{
       if(e.code===1)return ''
       throw e
     })
     if(!value){
       identity.push('-c','user.name=Roundtable','-c','user.email=roundtable@localhost')
       break
     }
   }
   reason='无法为交付结果创建压缩提交'
   const finished=run.tasks.filter(t=>t.state==='integrated')
   const tasks=finished.map(t=>'- '+t.id+' '+firstLine(t.title,100))
   const message=[firstLine(finished.length===1?finished[0].title:spec.plan.goal,72),'',...tasks,'','Roundtable 计划 v'+version].join('\n')
   const tree=await git('rev-parse','--verify',head+'^{tree}')
   const commit=await git(...identity,'commit-tree',tree,'-p',spec.base,'-m',message)
   const stem='roundtable/plan-v'+version
   for(let i=1;;i++){
     const name=i===1?stem:stem+'-'+i
     const ref='refs/heads/'+name
     reason='无法新建分支 '+name+'，请检查仓库写入权限和引用锁'
     try{
       // An all-zero old ID requires the ref to be absent, even if another plan races us.
       await git('update-ref','--no-deref',ref,commit,'0'.repeat(commit.length))
     }catch{
       // Only an occupied name warrants trying another suffix.
       await git('show-ref','--verify','--quiet',ref)
       continue
     }
     run.branch={name,commit}
     delete run.branchError
     run.summary=[run.summary,'已提交到分支 '+name+'（未合并）'].filter(Boolean).join('\n')
     return
   }
 }catch{
   run.branchError=reason
 }
}

// A merge grant identifies both ends of a local fast-forward. Never use the
// heuristic delivery label as authority to modify a checkout.
export async function mergeTarget(run){
 const {spec,branch}=run
 if(run.status!=='done'||!branch?.commit)throw Error('没有可合入的交付')
 const git=gitIn(spec.repo)
 const ref=await git('symbolic-ref','HEAD')
 if(!ref.startsWith('refs/heads/')||ref==='refs/heads/'+branch.name)throw Error('请切换到接收交付的本地分支')
 const head=await git('rev-parse','HEAD')
 if(head!==spec.base||await git('rev-parse','--verify','refs/heads/'+branch.name)!==branch.commit)
   throw Error('基线或交付分支已变化，请手动核对')
 if(await git('status','--porcelain','--untracked-files=all'))throw Error('工作区不干净，无法合入')
 return {ref,head,commit:branch.commit}
}
export async function mergeDelivery(run,target){
 const current=await mergeTarget(run)
 if(!target||current.ref!==target.ref||current.head!==target.head||current.commit!==target.commit)
   throw Error('合入目标已变化')
 const git=gitIn(run.spec.repo)
 await git('merge','--ff-only','--no-edit','--no-autostash','--no-overwrite-ignore',current.commit)
 if(await git('rev-parse','HEAD')!==current.commit)throw Error('请核对合入后的提交')
}
