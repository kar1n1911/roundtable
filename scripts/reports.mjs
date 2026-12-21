import {reports} from '../src/core.mjs'
const [room,round]=process.argv.slice(2)
if(!room){console.error('node scripts/reports.mjs ROOM [ROUND_ID]');process.exit(1)}
const groups=reports(room).filter(x=>!round||x.round===round)
const names={answer:'独立作答',review:'交叉审查',verify:'分歧复核',summary:'综合结论'}
let prior
for(const x of groups){
 if(prior!==x.round){
   console.log('# '+room+' · '+x.round+'\n\n'+x.question+'\n')
   if(x.source)console.log('来源 · '+x.source.round+' · '+names[x.source.phase]+' · '+x.source.kind+'\n')
   prior=x.round
 }
 console.log('## '+names[x.phase]+'\n')
 for(const d of x.documents)console.log('### '+d.label+' · '+d.who+'\n\n'+d.body+'\n')
}
