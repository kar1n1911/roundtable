import {platform} from '../platform.mjs'

// Per invocation only. The caller supplies the room grant, never the model payload.
// scratch is read-only inside a disposable copy created and deleted by the executor around one call.
export function effectiveMode(workspace,mode='read'){
 if(!workspace)return 'read'
 if(!['read','scratch','workspace','full'].includes(mode))throw Error('无效的工作区权限')
 return mode==='scratch'?'read':mode
}
// agy gives print-mode models read_file and a terminal, but no listing or search tool. Without the terminal a
// search reads every file. On macOS its sandbox applies the write_file deny rule to commands as well, so a
// read-only seat can run them. The sandboxes on other systems are unverified, so there the terminal stays off.
// Denied tools return an error the model can work around. Tools that would ask end the whole reply in print mode.
function agySettings(workspace,permission,os){
 const mode=effectiveMode(workspace,permission),allowNonWorkspaceAccess=mode==='full'
 if(!workspace)return {toolPermission:'strict',allowNonWorkspaceAccess}
 if(mode!=='read'||permission==='scratch')return {toolPermission:'proceed-in-sandbox',allowNonWorkspaceAccess}
 return os==='darwin'?{toolPermission:'proceed-in-sandbox',allowNonWorkspaceAccess,permissions:{deny:[`write_file(${workspace})`]}}
   :{toolPermission:'request-review',allowNonWorkspaceAccess,permissions:{deny:['command(*)']}}
}
export const agyTerminal=(workspace,permission,os=platform)=>agySettings(workspace,permission,os).toolPermission==='proceed-in-sandbox'
export function cliPermissions(runtime,workspace,permission,os=platform){
 const mode=effectiveMode(workspace,permission)
 const write=mode!=='read',full=mode==='full'
 if(runtime==='codex')return ['--sandbox',full?'danger-full-access':write?'workspace-write':'read-only']
 if(runtime==='agy'){
   return ['--sandbox','--mode',write?'accept-edits':'plan','--settings',JSON.stringify(agySettings(workspace,permission,os))]
 }
 if(runtime==='claude'){
   if(!workspace)return ['--tools','']
   const controls=full?['--safe-mode','--settings',JSON.stringify({permissions:{allow:['Read(//**)','Edit(//**)']}})]:['--restricted']
   return [...controls,'--permission-mode',write?'acceptEdits':'plan','--tools',write?'Read,Glob,Grep,Bash,Edit,Write':'Read,Glob,Grep,Bash']
 }
 throw Error('未知运行环境')
}
