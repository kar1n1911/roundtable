// Budget the UTF-8 JSON sent to a seat. Keep the question, every anonymous
// label and both ends of long documents (including terminal review markers).
const size=value=>Buffer.byteLength(JSON.stringify(value))
export function budgetBytes(kib=64){
 if(![32,64,96].includes(kib))throw Error('研究上下文预算需为 32、64 或 96 KiB')
 return kib*1024
}
function excerpt(text,limit){
 const chars=Array.from(text)
 let lo=0,hi=chars.length,best='…'
 while(lo<=hi){
   const n=(lo+hi)>>1,head=Math.ceil(n*.6)
   const part=chars.slice(0,head).join('')+'\n[节选，已省略中段]\n'+chars.slice(chars.length-(n-head)).join('')
   if(size(part)<=limit){best=part;lo=n+1}else hi=n-1
 }
 return best
}
export function fitHistory(input,limit){
 if(size(input)<=limit)return 0
 const entries=[]
 for(const stage of ['prior','materials','delivery','answer','review','verify']){
   const group=input[stage]??{}
   for(const [label,text] of Object.entries(group)){
     entries.push({group,label,text,bytes:size(text)})
     group[label]=''
   }
 }
 let left=limit-size(input),clipped=0
 entries.sort((a,b)=>a.bytes-b.bytes)
 for(const [i,{group,label,text,bytes}] of entries.entries()){
   const share=2+Math.floor(left/(entries.length-i))
   if(bytes>share)clipped++
   group[label]=bytes<=share?text:excerpt(text,share)
   left-=size(group[label])-2
 }
 if(size(input)>limit)throw Error('研究材料超过预算，请缩短题目')
 return clipped
}
