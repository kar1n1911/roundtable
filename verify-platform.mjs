import assert from 'node:assert/strict'
import {closeSync,fstatSync,lstatSync,mkdirSync,mkdtempSync,openSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {checkCommandLine,envValue,findExecutable,isRoot,isWindows,orcaCommand,reservedName,resolveCommand,sameFile,samePath,searchPath,shimTarget,splitRoot,withEnv} from './src/platform.mjs'
import {docxText} from './src/docx.mjs'
import {fakeCli,writeDocx} from './tests/fixtures.mjs'

const dir=mkdtempSync(join(tmpdir(),'rt-platform-'))
try{
 // PATH keeps the user's order, drops relative entries and duplicates, then adds install folders.
 const a=join(dir,'a'),b=join(dir,'b')
 const path=searchPath([a,'relative',b,a,''].join(delimiter)).split(delimiter)
 assert.deepEqual(path.slice(0,2),[a,b])
 assert.ok(!path.includes('relative'))
 if(process.platform==='darwin')assert.ok(path.includes('/opt/homebrew/bin'))
 if(process.platform==='linux')assert.ok(path.includes('/usr/bin'))

 // Environment changes replace a variable whatever its case on Windows.
 const env=withEnv({Path:'x',KEEP:'1',DROP:'2'},{PATH:'y',DROP:undefined})
 assert.equal(envValue(env,'PATH'),'y')
 assert.equal(env.KEEP,'1')
 assert.ok(!('DROP' in env))
 if(isWindows)assert.ok(!('Path' in env))

 assert.ok(findExecutable('node'))
 assert.equal(findExecutable('roundtable-missing-tool'),null)

 // npm, pnpm and npm.cmd shims resolve to the script they forward to.
 const bin=join(dir,'bin'),codex=join(bin,'node_modules','@openai','codex','bin'),npm=join(bin,'node_modules','npm','bin')
 mkdirSync(codex,{recursive:true});mkdirSync(npm,{recursive:true})
 writeFileSync(join(codex,'codex.js'),'');writeFileSync(join(npm,'npm-cli.js'),'')
 writeFileSync(join(bin,'codex.cmd'),'@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
 writeFileSync(join(bin,'npm.cmd'),':: Created by npm\r\n@ECHO OFF\r\nSET "NODE_EXE=%~dp0\\node.exe"\r\nSET "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"\r\nSET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"\r\n"%NODE_EXE%" "%NPM_CLI_JS%" %*\r\n')
 writeFileSync(join(bin,'other.cmd'),'@echo off\r\nstart something %*\r\n')
 assert.equal(shimTarget(join(bin,'codex.cmd')),join(codex,'codex.js'))
 assert.equal(shimTarget(join(bin,'npm.cmd')),join(npm,'npm-cli.js'))
 assert.equal(shimTarget(join(bin,'other.cmd')),null)

 fakeCli(bin,'echo-args','process.stdout.write(JSON.stringify(process.argv.slice(2)))')
 const [file,args]=resolveCommand('echo-args',['a b','"q"','%PATH%','&|<>^'],bin)
 if(isWindows){
   assert.equal(file,process.execPath)
   assert.throws(()=>resolveCommand('other',[],bin),/批处理/)
   assert.throws(()=>checkCommandLine(file,['x'.repeat(33000)]),/命令行/)
 }else assert.deepEqual([file,args],['echo-args',['a b','"q"','%PATH%','&|<>^']])
 const {execFileSync}=await import('node:child_process')
 // Shell metacharacters reach the program verbatim; no shell ever parses them.
 assert.deepEqual(JSON.parse(execFileSync(isWindows?file:join(bin,file),args,{encoding:'utf8',windowsHide:true})),['a b','"q"','%PATH%','&|<>^'])

 assert.ok(isRoot(isWindows?'C:\\':'/'))
 assert.ok(!isRoot(dir))
 assert.deepEqual(splitRoot(isWindows?'C:\\Users\\x':'/Users/x'),isWindows?{root:'C:\\',rest:'Users\\x'}:{root:'/',rest:'Users/x'})

 for(const name of ['NUL','con.txt','COM1','a.','b '])assert.equal(reservedName(name),isWindows,name)
 assert.ok(!reservedName('console.js')&&!reservedName('nullable.ts'))

 // Paths and files compare by identity, not spelling.
 assert.ok(samePath(dir,join(dir,'bin','..')))
 assert.ok(!samePath(dir,bin))
 const sample=join(dir,'sample.txt')
 writeFileSync(sample,'x')
 const fd=openSync(sample,'r'),linked=lstatSync(sample),opened=fstatSync(fd)
 closeSync(fd)
 if(isWindows)console.log('lstat/fstat',JSON.stringify(Object.fromEntries(['ino','dev','nlink','size','mtimeMs','birthtimeMs'].map(k=>[k,[linked[k],opened[k]]]))))
 assert.ok(sameFile(linked,opened))
 assert.ok(!sameFile(linked,lstatSync(join(bin,'codex.cmd'))))

 const named=join(dir,'orca-cli')
 assert.deepEqual(orcaCommand(['status'],{ORCA_CLI_COMMAND:named}).slice(0,2),[named,['status']])

 assert.equal(docxText(writeDocx('A &amp; B\n\tC')),'A &amp; B\n\tC')
 assert.throws(()=>docxText(Buffer.from('not a zip')),/无法提取/)
 console.log('PASS PATH order, env case, executable lookup, npm shims, verbatim arguments, roots, reserved names, Orca CLI and docx')
}finally{rmSync(dir,{recursive:true,force:true})}
