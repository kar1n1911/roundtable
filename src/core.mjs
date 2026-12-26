import {DatabaseSync} from 'node:sqlite'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {USER} from './identity.mjs'
import {dataDir} from './data-dir.mjs'

export function act({room,who,op='read',body='',id=0,after=0},dir=dataDir()) {
  for(const name of [room,who]) if(typeof name!=='string'|| !/^[\p{L}\p{N}_-]{1,48}$/u.test(name)) throw Error('名称限 1–48 个字母、数字、汉字、下划线或连字符')
  if(typeof body!=='string')throw Error('消息正文必须是文本')
  if(who===USER&&body.length>4000)throw Error('输入内容限 4000 字符')
  if(body.includes('\0'))throw Error('消息正文不能包含空字符')
  body=body.trim()
  if(['say','task','submit','reject'].includes(op)&&!body) throw Error('请填写内容')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const db=new DatabaseSync(join(dir,'rooms.db'))
  try {
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,room TEXT,who TEXT,op TEXT,body TEXT,task INTEGER,at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE INDEX IF NOT EXISTS byroom ON events(room,seq);
      CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY,room TEXT,title TEXT,state TEXT,owner TEXT,result TEXT);`)
    db.exec(`BEGIN ${op==='read'?'':'IMMEDIATE'}`)
    const run=(s,...a)=>db.prepare(s).run(...a)
    if(op!=='read'){
      if(op==='task') id=run("INSERT INTO tasks(room,title,state) VALUES(?,?,'open')",room,body).lastInsertRowid
      else if(op==='say') id=null
      else {
        const rule=new Map([
          ['claim',["state='working',owner=? WHERE room=? AND id=? AND state='open'",who,room,id]],
          ['release',["state='open',owner=NULL WHERE room=? AND id=? AND state='working' AND owner=?",room,id,who]],
          ['reclaim',who===USER&&["state='open',owner=NULL WHERE room=? AND id=? AND state IN ('working','review')",room,id]],
          ['submit',["state='review',result=? WHERE room=? AND id=? AND state='working' AND owner=?",body,room,id,who]],
          ['approve',["state='done' WHERE room=? AND id=? AND state='review' AND owner<>?",room,id,who]],
          ['reject',["state='working' WHERE room=? AND id=? AND state='review' AND owner<>?",room,id,who]],
          ['close',who===USER&&["state='done' WHERE room=? AND id=? AND state<>'done'",room,id]]
        ]).get(op)
        if(!rule||!run('UPDATE tasks SET '+rule[0],...rule.slice(1)).changes) throw Error('状态或身份不允许此操作，请刷新')
      }
      run('INSERT INTO events(room,who,op,body,task) VALUES(?,?,?,?,?)',room,who,op==='reclaim'?'release':op,op==='reclaim'?'用户收回任务':body,id)
    }
    const events=db.prepare('SELECT seq,who,op,body,task,at FROM events WHERE room=? AND seq>? ORDER BY seq '+(after?'ASC':'DESC')+' LIMIT 30').all(room,after)
    if(!after) events.reverse()
    const tasks=db.prepare("SELECT id,title,state,owner,result FROM tasks WHERE room=? ORDER BY state='done', id DESC LIMIT 50").all(room)
    db.exec('COMMIT')
    return {room,events,tasks,cursor:events.at(-1)?.seq??after}
  } finally {db.close()}
}

// No API for inserting individual responses. Only complete batches become readable.
export function publishResearch(r,phase,answers,dir=dataDir()){
 const db=new DatabaseSync(join(dir,'rooms.db'))
 try{
   db.exec(`PRAGMA busy_timeout=5000;
     CREATE TABLE IF NOT EXISTS reports(round TEXT,phase TEXT,room TEXT,question TEXT,documents TEXT,PRIMARY KEY(round,phase));
     CREATE TABLE IF NOT EXISTS research_links(room TEXT,round TEXT,parent TEXT,phase TEXT,kind TEXT,PRIMARY KEY(room,round));
     BEGIN IMMEDIATE`)
   const docs=r.people.flatMap((p,i)=>answers[p.who]?[{label:String.fromCharCode(65+i),who:p.who,body:answers[p.who]}]:[])
   if(docs.length!==(phase==='summary'?1:r.people.length))throw Error('阶段尚未完成')
   const saved=db.prepare('INSERT OR IGNORE INTO reports VALUES(?,?,?,?,?)').run(r.id,phase,r.room,r.question,JSON.stringify(docs))
   if(saved.changes){
     if(r.source)db.prepare('INSERT OR IGNORE INTO research_links VALUES(?,?,?,?,?)').run(r.room,r.id,r.source.round,r.source.phase,r.source.kind)
     const add=db.prepare('INSERT INTO events(room,who,op,body) VALUES(?,?,?,?)')
     if(phase==='answer')add.run(r.room,USER,'question',r.question)
     for(const doc of docs)add.run(r.room,doc.who,phase,doc.label+' · '+doc.body.slice(0,350)+(doc.body.length>350?'…':''))
   }
   db.exec('COMMIT')
 }finally{db.close()}
}
export function reports(room,dir=dataDir(),round){
 const db=new DatabaseSync(join(dir,'rooms.db'),{readOnly:true})
 try{
   db.exec('PRAGMA busy_timeout=3000')
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='reports'").get())return []
   const linked=db.prepare("SELECT 1 FROM sqlite_master WHERE name='research_links'").get()
   const join=linked?' LEFT JOIN research_links l ON l.room=r.room AND l.round=r.round':''
   const cols=linked?',l.parent,l.phase AS origin,l.kind':''
   const rows=db.prepare('SELECT r.*'+cols+' FROM reports r'+join+' WHERE r.room=?'+(round?' AND r.round=?':'')+' ORDER BY r.rowid').all(...(round?[room,round]:[room]))
   return rows.map(({parent,origin,kind,...x})=>({...x,documents:JSON.parse(x.documents),...(parent?{source:{round:parent,phase:origin,kind}}:{})}))
 }finally{db.close()}
}

// Keep polling small. The original message stays in SQLite as a single event.
export function previewBoard(board){
 const preview=(text)=>text.slice(0,1200).replace(/[\uD800-\uDBFF]$/,'')+'…'
 return {...board,
   events:board.events?.map(e=>e.body.length>4000?{...e,body:preview(e.body),detail:'e'+e.seq}:e),
   tasks:board.tasks?.map(t=>({...t,
     ...(t.title.length>4000?{title:preview(t.title),titleDetail:'t'+t.id}:{}),
     ...(t.result?.length>4000?{result:preview(t.result),resultDetail:'r'+t.id}:{})
   }))
 }
}
// An agent pays for every character of a snapshot. Work in review keeps its evidence.
export function briefBoard(board){
 const cut=(text,n)=>text?.length>n?text.slice(0,n).replace(/[\uD800-\uDBFF]$/,'')+'…':text
 const open=board.tasks.filter(t=>t.state!=='done'),done=board.tasks.filter(t=>t.state==='done').slice(0,5)
 return {...board,events:board.events.slice(-12).map(e=>({...e,body:cut(e.body,400)})),
   tasks:[...open.map(t=>t.state==='review'?t:{...t,title:cut(t.title,400),result:cut(t.result,400)}),...done.map(t=>({...t,title:cut(t.title,200),result:cut(t.result,200)}))]}
}
export function messagePage({room,key,page},dir=dataDir()){
 if(typeof key!=='string'||!/^([etr])[1-9]\d{0,15}$/.test(key)||!Number.isSafeInteger(page)||page<0||page>100000)throw Error('无效的消息页')
 const [table,column,id]=key[0]==='e'?['events','body','seq']:['tasks',key[0]==='t'?'title':'result','id']
 const db=new DatabaseSync(join(dir,'rooms.db'),{readOnly:true})
 try{
   const row=db.prepare('SELECT substr('+column+',?,8000) AS text,length('+column+') AS n FROM '+table+' WHERE room=? AND '+id+'=?').get(page*8000+1,room,Number(key.slice(1)))
   if(!row?.text)throw Error('找不到这条消息或页码已失效')
   return {text:row.text,pages:Math.ceil(row.n/8000)}
 }finally{db.close()}
}
