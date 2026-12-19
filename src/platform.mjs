// Operating system differences live here: PATH handling, finding and starting
// executables, the Orca CLI, the browser and system file dialogs.
import {execFile} from 'node:child_process'
import {existsSync,readFileSync,readdirSync,realpathSync,statSync} from 'node:fs'
import {homedir} from 'node:os'
import {basename,delimiter,dirname,extname,isAbsolute,join,parse} from 'node:path'

export const platform=process.platform
export const isWindows=platform==='win32'
const installDirs={
 darwin:['/opt/homebrew/bin','/usr/local/bin'],
 linux:['/usr/local/bin','/usr/bin','/bin',join(homedir(),'.local','bin')],
 win32:[]
}

/** The user's PATH first, then the usual install folders. Relative entries are dropped. */
export function searchPath(base=envValue(process.env,'PATH')??''){
 const seen=new Set(),dirs=[]
 for(const dir of [...base.split(delimiter),...(installDirs[platform]??[])]){
   const key=isWindows?dir.toLowerCase():dir
   if(dir&&isAbsolute(dir)&&!seen.has(key)){seen.add(key);dirs.push(dir)}
 }
 return dirs.join(delimiter)
}

/** Windows environment names ignore case, but a spread copy does not. */
export function envValue(env,name){
 if(!isWindows)return env[name]
 const key=Object.keys(env).find(k=>k.toUpperCase()===name.toUpperCase())
 return key===undefined?undefined:env[key]
}
export function withEnv(base,changes){
 const env={...base}
 for(const [name,value] of Object.entries(changes)){
   if(isWindows)for(const key of Object.keys(env))if(key.toUpperCase()===name.toUpperCase())delete env[key]
   if(value===undefined)delete env[name]
   else env[name]=value
 }
 return env
}

/** The few variables Windows programs cannot start without, for minimal child environments. */
export function systemEnv(){
 if(!isWindows)return {}
 const keep=['SystemRoot','SystemDrive','windir','ComSpec','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','HOMEDRIVE','HOMEPATH','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']
 return Object.fromEntries(keep.flatMap(k=>{const v=envValue(process.env,k);return v===undefined?[]:[[k,v]]}))
}

export function findExecutable(name,path=searchPath()){
 const exts=isWindows&&!extname(name)?(envValue(process.env,'PATHEXT')||'.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean):['']
 const dirs=isAbsolute(name)?['']:path.split(delimiter)
 for(const dir of dirs)for(const ext of exts){
   const file=dir?join(dir,name+ext):name+ext
   try{if(statSync(file).isFile())return file}catch{/* Try the next candidate. */}
 }
 return null
}

// cmd.exe reparses its whole command line, so model text must never reach it.
// npm and pnpm shims only forward to a script; run that script with Node instead.
export function shimTarget(file){
 let text
 try{text=readFileSync(file,'utf8')}catch{return null}
 const dir=dirname(file)
 const forwarded=[...text.matchAll(/"%~?dp0%?\\([^"%]+?\.(?:c?js|mjs|exe))"\s+%\*/gi)].map(m=>join(dir,...m[1].split('\\')))
 if(/npm-cli\.js/i.test(text))forwarded.push(join(dir,'node_modules','npm','bin','npm-cli.js'))
 return forwarded.find(x=>existsSync(x))??null
}

/** Resolves [file,args] that execFile can start without a shell on every platform. */
export function resolveCommand(name,args=[],path=searchPath()){
 if(!isWindows)return [name,args]
 const file=findExecutable(name,path)
 if(!file)return [name,args]
 if(!/\.(cmd|bat)$/i.test(file))return [file,args]
 const target=shimTarget(file)
 if(!target)throw Error(basename(file)+' 是批处理脚本，无法安全传递参数。请安装可执行文件版本或 npm 全局包')
 return /\.exe$/i.test(target)?[target,args]:[process.execPath,[target,...args]]
}

/** Windows limits a whole command line to 32767 UTF-16 units. */
export function checkCommandLine(file,args){
 if(!isWindows)return
 const length=[file,...args].reduce((n,a)=>n+a.length+3+(a.match(/["\\]/g)?.length??0),0)
 if(length>32000)throw Error('输入超过 Windows 命令行长度上限，请降低输入预算或改用其他席位')
}

const orcaNames={darwin:['orca'],linux:['orca-ide','orca'],win32:['orca']}
const orcaApps=()=>platform==='darwin'?['/Applications',join(homedir(),'Applications')].map(d=>join(d,'Orca.app','Contents','Resources','bin','orca')):[]
/** [file,args,env] for the Orca CLI. Orca exports ORCA_CLI_COMMAND to the processes it starts. */
export function orcaCommand(args,env=process.env){
 const named=envValue(env,'ORCA_CLI_COMMAND')
 const cli=named||orcaApps().find(f=>existsSync(f))||orcaNames[platform]?.map(n=>findExecutable(n)).find(Boolean)||'orca'
 if(!isWindows||!/\.(cmd|bat)$/i.test(cli))return [cli,args,env]
 // orca.cmd starts Orca's Electron binary as Node with the bundled CLI script.
 const resources=dirname(dirname(cli))
 const script=join(resources,'app.asar.unpacked','out','cli','index.js')
 const app=dirname(resources)
 let exe=join(app,'Orca.exe')
 if(!existsSync(exe))exe=join(app,readdirSync(app).find(f=>/^orca.*\.exe$/i.test(f))??'Orca.exe')
 if(existsSync(script)&&existsSync(exe))return [exe,[script,...args],withEnv(env,{ELECTRON_RUN_AS_NODE:'1'})]
 throw Error('找不到 Orca CLI 的程序文件，请重新安装 Orca')
}

/** Windows maps these names to devices or silently renames them, so a model cannot use them there. */
export function reservedName(name){
 return isWindows&&(/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i.test(name)||/[. ]$/.test(name))
}

/** Matches '/', 'C:\\' and '\\\\server\\share\\'. */
export function isRoot(path){
 return typeof path==='string'&&isAbsolute(path)&&parse(path).root===path
}
/**
 * Whether two existing paths name the same place. The native resolver expands Windows
 * 8.3 short names such as RUNNER~1, which Git and other tools print in long form.
 */
export function samePath(a,b){
 const real=p=>{const r=realpathSync.native(p);return isWindows?r.toLowerCase():r}
 return real(a)===real(b)
}

/**
 * Whether two stats of one path describe the same file. Node 22.13 on Windows reports device 0
 * from lstat but the real volume from fstat, so there size and timestamps must agree instead.
 */
export function sameFile(a,b){
 if(a.ino===b.ino&&a.dev===b.dev)return true
 return isWindows&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.birthtimeMs===b.birthtimeMs
}

/** Splits an absolute path into its root and the rest. */
export function splitRoot(path){
 const {root}=parse(path)
 return {root,rest:path.slice(root.length)}
}

export function nodeCandidates(){
 const fixed={darwin:['/opt/homebrew/bin/node','/usr/local/bin/node'],linux:['/usr/local/bin/node','/usr/bin/node'],win32:[join(envValue(process.env,'ProgramFiles')||'C:\\Program Files','nodejs','node.exe')]}[platform]??[]
 return [...fixed.filter(x=>existsSync(x)),findExecutable('node')].filter(Boolean)
}

const run=(file,args,timeout)=>new Promise((resolve,reject)=>execFile(file,args,{timeout,windowsHide:true,maxBuffer:1024*1024},(err,stdout,stderr)=>err?reject(Object.assign(err,{stdout,stderr})):resolve(stdout)))

export function openUrl(url){
 const [file,args]=platform==='darwin'?['/usr/bin/open',[url]]
   :isWindows?[join(envValue(process.env,'SystemRoot')||'C:\\Windows','System32','rundll32.exe'),['url.dll,FileProtocolHandler',url]]
   :[findExecutable('xdg-open')||'xdg-open',[url]]
 return run(file,args,10000).then(()=>{},()=>{throw Error('无法打开浏览器')})
}

const psQuote=s=>"'"+s.replace(/'/g,"''")+"'"
/**
 * Asks for a folder, a file to open or a file name to save. Returns '' when cancelled.
 * Titles and names are fixed strings from this plugin, never model output.
 */
export async function choosePath({kind,title,name='',filter='json'}){
 if(platform==='darwin'){
   const q=s=>JSON.stringify(s)
   const script=kind==='folder'?'POSIX path of (choose folder with prompt '+q(title)+')'
     :kind==='save'?'POSIX path of (choose file name with prompt '+q(title)+' default name '+q(name)+')'
     :'POSIX path of (choose file of type {"public.'+filter+'"} with prompt '+q(title)+')'
   try{return (await run('/usr/bin/osascript',['-e',script],120000)).trimEnd()}
   catch(e){if(e.stderr?.includes('(-128)'))return '';throw Error('无法打开系统选择器，请直接输入路径')}
 }
 if(isWindows){
   const dialog=kind==='folder'?'$d=New-Object System.Windows.Forms.FolderBrowserDialog;$d.Description='+psQuote(title)+';$ok=$d.ShowDialog();$p=$d.SelectedPath'
     :'$d=New-Object System.Windows.Forms.'+(kind==='save'?'SaveFileDialog;$d.FileName='+psQuote(name):'OpenFileDialog')+';$d.Title='+psQuote(title)+';$d.Filter='+psQuote(filter.toUpperCase()+'|*.'+filter)+';$ok=$d.ShowDialog();$p=$d.FileName'
   const script='[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms;'+dialog+';if($ok -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Out.Write($p)}'
   const shell=join(envValue(process.env,'SystemRoot')||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
   try{return (await run(shell,['-NoProfile','-NonInteractive','-STA','-Command',script],120000)).trim()}
   catch{throw Error('无法打开系统选择器，请直接输入路径')}
 }
 const zenity=findExecutable('zenity'),kdialog=findExecutable('kdialog')
 const start=kind==='save'?join(homedir(),name):homedir()+'/'
 const [file,args]=zenity?[zenity,['--file-selection','--title='+title,...(kind==='folder'?['--directory']:kind==='save'?['--save','--filename='+start]:['--file-filter=*.'+filter])]]
   :kdialog?[kdialog,['--title',title,...(kind==='folder'?['--getexistingdirectory',start]:kind==='save'?['--getsavefilename',start,'*.'+filter]:['--getopenfilename',start,'*.'+filter])]]
   :[null,[]]
 if(!file)throw Error('未找到 zenity 或 kdialog，请直接输入路径')
 try{return (await run(file,args,120000)).trim()}
 catch(e){if(e.code===1)return '';throw Error('无法打开系统选择器，请直接输入路径')}
}
