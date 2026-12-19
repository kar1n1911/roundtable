// Per invocation only. The caller supplies the room grant, never the model payload.
// scratch is read-only inside a disposable copy created and deleted by the executor around one call.
export function effectiveMode(workspace,mode='read'){
 if(!workspace)return 'read'
 if(!['read','scratch','workspace','full'].includes(mode))throw Error('无效的工作区权限')
 return mode==='scratch'?'read':mode
}
export function cliPermissions(runtime,workspace,permission){
 const mode=effectiveMode(workspace,permission)
 const write=mode!=='read',full=mode==='full'
 if(runtime==='codex')return ['--sandbox',full?'danger-full-access':write?'workspace-write':'read-only']
 if(runtime==='agy'){
   const scratch=Boolean(workspace)&&permission==='scratch'
   const settings={toolPermission:write||scratch?'proceed-in-sandbox':'strict',allowNonWorkspaceAccess:full}
   return ['--sandbox','--mode',write?'accept-edits':'plan','--settings',JSON.stringify(settings)]
 }
 if(runtime==='claude'){
   if(!workspace)return ['--tools','']
   const controls=full?['--safe-mode','--settings',JSON.stringify({permissions:{allow:['Read(//**)','Edit(//**)']}})]:['--restricted']
   return [...controls,'--permission-mode',write?'acceptEdits':'plan','--tools',write?'Read,Glob,Grep,Bash,Edit,Write':'Read,Glob,Grep,Bash']
 }
 throw Error('未知运行环境')
}
