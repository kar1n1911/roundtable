// Run from the repository root with Node 22.13+, Playwright and Chrome.
const {chromium}=require('playwright')
const {stripTypeScriptTypes}=require('node:module')
const {readFileSync}=require('node:fs')
const assert=require('node:assert/strict')

async function check(){
 const browser=await chromium.launch({channel:'chrome'})
 try{
   const page=await browser.newPage()
   page.setDefaultTimeout(4000)
   await page.setContent('<!doctype html><html><body></body></html>')
   await page.evaluate(()=>{
     let online=false
     const peers=Array.from({length:7},(_,i)=>({who:'成员'+i,model:'demo',state:'空闲'}))
     const study={round:'demo',question:'长报告',phase:'done',revealed:['summary']}
     window.orca={document:{get:async()=>({})},plugin:{on:()=>{},request:async(name,input)=>{
       if(name==='studio-list')return {current:'test',rooms:[{room:'test'}]}
       if(name==='workflows')return {items:[]}
       if(name==='report')return {documents:[{label:'A',who:'成员0',body:'正文\n'.repeat(200)}]}
       if(input.action==='service-start')online=true
       return {room:'test',peers,study,online,tasks:[],events:[]}
     }}}
   })
   const vendor=readFileSync('src/vendor/temml.js','utf8').replace('export default temml','')
   const studio=readFileSync('src/studio.ts','utf8').replace(/^import temml from .*$/m,'')
   await page.addScriptTag({content:vendor+'\n'+stripTypeScriptTypes(studio)})
   await page.locator('article').waitFor()
   for(const online of [false,true]){
     if(online){
       await page.getByText('启动后台',{exact:true}).click()
       await page.locator('#state').filter({hasText:'在线'}).waitFor()
     }
     for(const [width,height] of [[1280,800],[860,540],[621,500],[540,680],[375,620],[320,568]]){
       await page.setViewportSize({width,height})
       for(const notice of ['', '提示文本']){
         const metrics=await page.evaluate(notice=>{
           const q=s=>document.querySelector(s)
           q('#notice').textContent=notice
           const sc=q('.scroll'),state=q('#state'),start=q('#start')
           sc.scrollTop=sc.scrollHeight
           window.scrollTo(0,10000)
           const root=document.documentElement
           return {
             overflow:root.scrollHeight-innerHeight||root.scrollWidth-innerWidth||scrollY,
             rail:q('aside').getBoundingClientRect().bottom,
             footer:q('footer').getBoundingClientRect().bottom,
             scroll:sc.scrollTop,
             gap:start.hidden?null:start.getBoundingClientRect().left-state.getBoundingClientRect().right
           }
         },notice)
         assert.equal(metrics.overflow,0)
         if(width>620)assert.equal(metrics.rail,height)
         assert.ok(metrics.footer<=height+1&&metrics.scroll>1000)
         assert.ok(online?metrics.gap===null:metrics.gap>=6)
       }
     }
   }
   console.log('PASS 24 studio layouts: scroll containment, rail, footer and offline controls')
 }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1})
