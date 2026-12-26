import {execFile} from 'node:child_process'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {resolveCommand,searchPath,withEnv} from '../platform.mjs'

const execute=promisify(execFile)
const firstLine=(text,limit)=>{
 const line=Array.from(text.split(/[\r\n]/,1)[0])
 return line.length>limit?line.slice(0,limit-1).join('')+'…':line.join('')
}

export async function deliverBranch(run){
 const {head,spec,version}=run
 if(run.branch||!head||head===spec.base)return
 let reason='无法从集成仓库获取交付提交'
 try{
   const path=searchPath()
   const env=withEnv(process.env,{PATH:path,GIT_TERMINAL_PROMPT:'0',
     GIT_DIR:undefined,GIT_WORK_TREE:undefined,GIT_INDEX_FILE:undefined,GIT_COMMON_DIR:undefined,
     GIT_OBJECT_DIRECTORY:undefined,GIT_ALTERNATE_OBJECT_DIRECTORIES:undefined,GIT_NAMESPACE:undefined,
     GIT_AUTHOR_NAME:undefined,GIT_AUTHOR_EMAIL:undefined,GIT_COMMITTER_NAME:undefined,GIT_COMMITTER_EMAIL:undefined})
   async function git(...args){
     const [file,argv]=resolveCommand('git',args,path)
     const {stdout}=await execute(file,argv,{cwd:spec.repo,env,windowsHide:true,timeout:120000})
     return stdout.trim()
   }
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
