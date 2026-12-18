import {execFile} from 'node:child_process'
import {connection} from './oauth.mjs'

export function openBrowser(url){
 return new Promise((resolve,reject)=>execFile('/usr/bin/open',[url],{timeout:10000},err=>err?reject(Error('无法打开浏览器')):resolve()))
}

// Only this fixed set of messages crosses the worker boundary.
function message(error){
 const text=error?.message
 if(['授权已取消','授权超时','无法打开浏览器','授权账户已改变','未授予 ChatGPT 订阅使用权限','OAuth 会话被占用，请稍后重试','登录状态已改变，请重试'].includes(text))return text
 if(error?.code==='EPERM'||error?.code==='EACCES')return '无法访问本地认证服务，请检查权限'
 return '授权未完成，请检查网络和账号权限后重试'
}

export function signin(client=connection(),open=openBrowser,notify=()=>{}){
 let pending=null,notice=''
 function status(){
   try{return {authorized:client.authorized(),pending:!!pending,notice}}
   catch{return {authorized:false,pending:!!pending,notice:'无法读取本机授权记录'}}
 }
 function publish(){
   try{notify(status())}catch{/* The next room refresh also reads status. */}
 }
 function request(action){
   if(action==='login'&&!pending){
     const controller=new AbortController()
     notice=''
     const job={controller}
     pending=job
     job.done=client.login(open,controller.signal,()=>{notice='正在验证授权';publish()}).then(()=>{
       notice='授权成功'
     },e=>{notice=controller.signal.aborted?'授权已取消':message(e)}).finally(()=>{pending=null;publish()})
   }else if(action==='cancel'&&pending){
     pending.controller.abort()
     return pending.done.then(status)
   }else if(!['login','cancel','status'].includes(action))throw Error('未知授权操作')
   return status()
 }
 return {request,close:()=>request('cancel')}
}
