import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,dirname,join} from 'node:path'
import test from 'node:test'
import {isQuotaError,quotaResetAt} from './src/quota.mjs'
import {cliFailure} from './src/runtime.mjs'
import {fakeCli,removeTree} from './tests/fixtures.mjs'

const NONE={at:null,window:'unknown',source:''}
const local=(y,m,d,h,min,s=0)=>new Date(y,m-1,d,h,min,s,0).getTime()
const quotaErr=(provider,fields={})=>Object.assign(new Error(fields.message??'模型额度耗尽'),{code:'QUOTA',provider,...fields})

test('isQuotaError checks code===QUOTA safely',()=>{
 assert.equal(isQuotaError(quotaErr('agy')),true)
 assert.equal(isQuotaError({code:'QUOTA'}),true)
 assert.equal(isQuotaError(Object.assign(new Error('timeout'),{code:'TIMEOUT'})),false)
 assert.equal(isQuotaError(new Error('额度耗尽')),false)
 assert.equal(isQuotaError(null),false)
 assert.equal(isQuotaError(undefined),false)
 assert.equal(isQuotaError('QUOTA'),false)
 const hostile=new Proxy({},{get(){throw new Error('boom')}})
 assert.equal(isQuotaError(hostile),false)
})

test('agy selects group by model and picks latest reset time among 0% windows',async()=>{
 const t5h='2026-12-20T08:00:00Z'
 const tWeek='2026-12-25T00:00:00Z'
 const c5h='2026-12-20T07:30:00Z'
 const cWeek='2026-12-24T00:00:00Z'

 // Both Weekly and Five Hour are 0%: later reset time (Weekly) must win.
 const bothExhausted=[
   `Gemini Models\tWeekly\t0%\t${tWeek}`,
   `Gemini Models\tFive Hour\t0%\t${t5h}`,
   `Claude and GPT models\tWeekly\t0%\t${cWeek}`,
   `Claude and GPT models\tFive Hour\t45%\t${c5h}`
 ].join('\r\n')

 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:()=>bothExhausted}),
   {at:Date.parse(tWeek),window:'weekly',source:'agy usage'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'Gemini Carbon (High)'}),{usage:async()=>bothExhausted}),
   {at:Date.parse(tWeek),window:'weekly',source:'agy usage'}
 )
 // Direct string injection also supported alongside function injection.
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'claude-sonnet-4-5'}),{usage:bothExhausted}),
   {at:Date.parse(cWeek),window:'weekly',source:'agy usage'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gpt-5'}),{usage:()=>bothExhausted}),
   {at:Date.parse(cWeek),window:'weekly',source:'agy usage'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:null}),{usage:()=>bothExhausted}),
   {at:Date.parse(cWeek),window:'weekly',source:'agy usage'}
 )

 // Only Weekly exhausted for Gemini Models.
 const geminiWeeklyOnly=[
   `Gemini Models\tFive Hour\t18%\t${t5h}`,
   `Gemini Models\tWeekly\t0%\t${tWeek}`
 ].join('\n')
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-3-pro'}),{usage:()=>geminiWeeklyOnly}),
   {at:Date.parse(tWeek),window:'weekly',source:'agy usage'}
 )

 // Neither window exhausted in selected group (even if other group is 0%) -> at:null.
 const notExhausted=[
   `Gemini Models\tFive Hour\t12%\t${t5h}`,
   `Gemini Models\tWeekly\t80%\t${tWeek}`,
   `Claude and GPT models\tFive Hour\t0%\t${c5h}`,
   `Claude and GPT models\tWeekly\t0%\t${cWeek}`
 ].join('\n')
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-flash'}),{usage:()=>notExhausted}),
   NONE
 )

 // Usage failures and malformed outputs return at:null without throwing.
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:()=>{throw new Error('cli failed')}}),
   NONE
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:async()=>Promise.reject(new Error('timeout'))}),
   NONE
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:()=>'Gemini Models\tFive Hour\t0%\tnot-a-date'}),
   NONE
 )
})

test('agy recognizes real agy usage window labels and picks latest reset when both are 0%',async()=>{
 const t5h='2026-12-20T08:00:00Z'
 const tWeek='2026-12-25T00:00:00Z'
 const c5h='2026-12-20T07:30:00Z'

 // Real 4-line format: Gemini Weekly/Five Hour + Claude/GPT two rows with one empty reset column.
 const fiveHourExhausted=[
   `Gemini Models\tWeekly Limit Remaining\t80%\t${tWeek}`,
   `Gemini Models\tFive Hour Limit Remaining\t0%\t${t5h}`,
   `Claude and GPT models\tWeekly Limit Remaining\t100%\t`,
   `Claude and GPT models\tFive Hour Limit Remaining\t60%\t${c5h}`
 ].join('\n')
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:()=>fiveHourExhausted}),
   {at:Date.parse(t5h),window:'five-hour',source:'agy usage'}
 )

 // Both Gemini windows at 0%: picks later reset time and window='weekly'.
 const bothExhaustedReal=[
   `Gemini Models\tWeekly Limit Remaining\t0%\t${tWeek}`,
   `Gemini Models\tFive Hour Limit Remaining\t0%\t${t5h}`,
   `Claude and GPT models\tWeekly Limit Remaining\t100%\t`,
   `Claude and GPT models\tFive Hour Limit Remaining\t60%\t${c5h}`
 ].join('\n')
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:()=>bothExhaustedReal}),
   {at:Date.parse(tWeek),window:'weekly',source:'agy usage'}
 )
 const bothExhaustedReverse=[
   `Gemini Models\tFive Hour Limit Remaining\t0%\t${t5h}`,
   `Gemini Models\tWeekly Limit Remaining\t0%\t${tWeek}`,
   `Claude and GPT models\tWeekly Limit Remaining\t100%\t`,
   `Claude and GPT models\tFive Hour Limit Remaining\t60%\t${c5h}`
 ].join('\n')
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:()=>bothExhaustedReverse}),
   {at:Date.parse(tWeek),window:'weekly',source:'agy usage'}
 )

 // Window label variants (5 hour / 5-hour / five-hour / week, case-insensitive) and equal-timestamp tie-break.
 for(const label of ['5 hour limit','5-Hour Quota','FIVE-HOUR window']){
   assert.deepEqual(
     await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:`Gemini Models\t${label}\t0%\t${t5h}`}),
     {at:Date.parse(t5h),window:'five-hour',source:'agy usage'}
   )
 }
 for(const label of ['Week Limit Remaining','WEEKLY QUOTA']){
   assert.deepEqual(
     await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:`Gemini Models\t${label}\t0%\t${tWeek}`}),
     {at:Date.parse(tWeek),window:'weekly',source:'agy usage'}
   )
 }
 const sameReset=[
   `Gemini Models\tFive Hour Limit Remaining\t0%\t${tWeek}`,
   `Gemini Models\tWeekly Limit Remaining\t0%\t${tWeek}`
 ].join('\n')
 assert.deepEqual(
   await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'}),{usage:()=>sameReset}),
   {at:Date.parse(tWeek),window:'weekly',source:'agy usage'}
 )
})

test('agy default usage path runs fakeCli agy via resolveCommand/searchPath',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'roundtable-quota-'))
 const pathKey=Object.keys(process.env).find(k=>k.toUpperCase()==='PATH')??'PATH'
 const origPath=process.env[pathKey]
 try{
   fakeCli(dir,'agy',[
     "if(process.argv[2]!=='usage')process.exit(2)",
     "if(process.env.FAKE_AGY_FAIL==='1'){console.error('auth expired');process.exit(1)}",
     "process.stdout.write([",
     "  'Gemini Models\\tFive Hour\\t0%\\t2026-12-20T09:15:00Z',",
     "  'Gemini Models\\tWeekly\\t60%\\t2026-12-25T00:00:00Z',",
     "  'Claude and GPT models\\tFive Hour\\t35%\\t2026-12-20T08:00:00Z',",
     "  'Claude and GPT models\\tWeekly\\t0%\\t2026-12-23T12:00:00Z'",
     "].join('\\n')+'\\n')"
   ].join('\n'))
   process.env[pathKey]=[dir,dirname(process.execPath),...(origPath?[origPath]:[])].join(delimiter)

   assert.deepEqual(
     await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'})),
     {at:Date.parse('2026-12-20T09:15:00Z'),window:'five-hour',source:'agy usage'}
   )
   assert.deepEqual(
     await quotaResetAt(quotaErr('agy',{model:'claude-opus-4'})),
     {at:Date.parse('2026-12-23T12:00:00Z'),window:'weekly',source:'agy usage'}
   )

   process.env.FAKE_AGY_FAIL='1'
   assert.deepEqual(
     await quotaResetAt(quotaErr('agy',{model:'gemini-2.5-pro'})),
     NONE
   )
 }finally{
   delete process.env.FAKE_AGY_FAIL
   if(origPath===undefined)delete process.env[pathKey]
   else process.env[pathKey]=origPath
   await removeTree(dir)
 }
})

test('claude parses pipe epoch, 12h/24h reset times, tomorrow, cross-midnight and unparseable',async()=>{
 const afternoon=local(2026,6,15,14,10)
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'Claude AI usage limit reached|1797753600'}),{now:afternoon}),
   {at:1797753600000,window:'unknown',source:'message'}
 )
 // Falls back to error.message when diagnostic is absent.
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{message:'Claude 额度已尽 |1797753600'}),{now:afternoon}),
   {at:1797753600000,window:'unknown',source:'message'}
 )

 // Same day: 14:10 -> resets 3pm -> today 15:00.
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:"You've hit your limit · resets 3pm"}),{now:afternoon}),
   {at:local(2026,6,15,15,0),window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'5-hour limit reached · resets at 3:30pm'}),{now:afternoon}),
   {at:local(2026,6,15,15,30),window:'five-hour',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'Weekly limit reached · resets 15:00'}),{now:afternoon}),
   {at:local(2026,6,15,15,0),window:'weekly',source:'message'}
 )

 // Tomorrow when more than ten minutes past today's reset.
 const lateAfternoon=local(2026,6,15,16,20)
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'Limit reached, resets 3pm'}),{now:lateAfternoon}),
   {at:local(2026,6,16,15,0),window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'Limit reached, resets at 3:30pm'}),{now:lateAfternoon}),
   {at:local(2026,6,16,15,30),window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'Limit reached, resets 15:00'}),{now:local(2026,6,15,15,0)}),
   {at:local(2026,6,15,15,1),window:'unknown',source:'message'}
 )

 // Cross-midnight (23:40 -> resets 12:30am / resets 00:30 -> next day 00:30; plus year boundary).
 const nearMidnight=local(2026,6,15,23,40)
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'Usage limit reached, resets at 12:30am'}),{now:nearMidnight}),
   {at:local(2026,6,16,0,30),window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'Usage limit reached, resets 00:15'}),{now:local(2026,12,31,23,50)}),
   {at:local(2027,1,1,0,15),window:'unknown',source:'message'}
 )
 // Noon 12pm check.
 assert.deepEqual(
   await quotaResetAt(quotaErr('claude',{diagnostic:'resets 12pm'}),{now:local(2026,6,15,11,0)}),
   {at:local(2026,6,15,12,0),window:'unknown',source:'message'}
 )

 // Unparseable / invalid clock values.
 for(const bad of ['Quota exceeded without timestamp','resets 25:00','resets 13pm','resets 3:75pm','resets 3 times']){
   assert.deepEqual(await quotaResetAt(quotaErr('claude',{diagnostic:bad}),{now:afternoon}),NONE)
 }
})

test('codex parses relative durations, clock times, cross-midnight/tomorrow and unparseable',async()=>{
 const base=local(2026,6,15,14,0)
 assert.deepEqual(
   await quotaResetAt(quotaErr('codex',{diagnostic:'Usage limit reached. Please try again in 2 hours 5 minutes.'}),{now:base}),
   {at:base+(2*3600+5*60)*1000,window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('codex',{diagnostic:'Quota exhausted, available in 37 minutes'}),{now:base}),
   {at:base+37*60*1000,window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('codex',{diagnostic:'Please try again at 3:05 PM'}),{now:base}),
   {at:local(2026,6,15,15,5),window:'unknown',source:'message'}
 )

 // Tomorrow when 3:05 PM has already passed today.
 const evening=local(2026,6,15,18,0)
 assert.deepEqual(
   await quotaResetAt(quotaErr('codex',{diagnostic:'Please try again at 3:05 PM'}),{now:evening}),
   {at:local(2026,6,16,15,5),window:'unknown',source:'message'}
 )

 // Cross-midnight via relative duration and via AM clock time.
 const lateNight=local(2026,6,15,23,20)
 assert.deepEqual(
   await quotaResetAt(quotaErr('codex',{diagnostic:'try again in 2 hours 5 minutes'}),{now:lateNight}),
   {at:local(2026,6,16,1,25),window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('codex',{diagnostic:'try again at 1:05 AM'}),{now:lateNight}),
   {at:local(2026,6,16,1,5),window:'unknown',source:'message'}
 )

 // Prioritizes explicit "try again ..." over earlier tool timing log lines.
 assert.deepEqual(
   await quotaResetAt(quotaErr('codex',{diagnostic:'Command finished in 2 seconds\nERROR: try again in 37 minutes'}),{now:base}),
   {at:base+37*60*1000,window:'unknown',source:'message'}
 )

 // Unparseable messages.
 for(const bad of ['Usage limit exceeded','Error in 3 modules','Failed in 3d pipeline']){
   assert.deepEqual(await quotaResetAt(quotaErr('codex',{diagnostic:bad}),{now:base}),NONE)
 }
})

test('chatgpt parses retry-after header and JSON resets_in_seconds and handles invalid inputs',async()=>{
 const base=1797750000000
 assert.deepEqual(
   await quotaResetAt(quotaErr('chatgpt',{diagnostic:'HTTP 429 Too Many Requests\r\nRetry-After: 120\r\n'}),{now:base}),
   {at:base+120000,window:'unknown',source:'retry-after'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('chatgpt',{diagnostic:'{"error":{"type":"usage_limit_reached","resets_in_seconds":1800}}'}),{now:base}),
   {at:base+1800000,window:'unknown',source:'message'}
 )
 assert.deepEqual(
   await quotaResetAt(quotaErr('chatgpt',{diagnostic:'429 response: {"detail":{"resets_in_seconds":90.5}}'}),{now:base}),
   {at:base+90500,window:'unknown',source:'message'}
 )

 for(const bad of ['retry-after: abc','retry-after: -10','{"resets_in_seconds":0}','{"resets_in_seconds":-5}','{"error":"rate_limit"}']){
   assert.deepEqual(await quotaResetAt(quotaErr('chatgpt',{diagnostic:bad}),{now:base}),NONE)
 }
})

test('quotaResetAt never throws on malformed errors or options',async()=>{
 assert.deepEqual(await quotaResetAt(),NONE)
 assert.deepEqual(await quotaResetAt(null,null),NONE)
 assert.deepEqual(await quotaResetAt('not-an-object'),NONE)
 assert.deepEqual(await quotaResetAt(quotaErr('unknown',{diagnostic:'resets 3pm'})),NONE)
 assert.deepEqual(await quotaResetAt(quotaErr('claude',{diagnostic:'resets 3pm'}),{now:Number.NaN}),NONE)
 const hostile=new Proxy({},{get(){throw new Error('hostile getter')}})
 assert.deepEqual(await quotaResetAt(hostile),NONE)
})

test('only explicit retry durations count, and HTTP dates are absolute',async()=>{
 const now=Date.parse('2026-12-20T14:30Z')
 assert.deepEqual(await quotaResetAt(quotaErr('codex',{diagnostic:'Build available in 2 hours',message:'retry in 1h'}),{now}),NONE)
 assert.deepEqual(await quotaResetAt(quotaErr('codex',{diagnostic:'Built in 2 hours\nerror: 429 Too Many Requests'}),{now}),NONE)
 for(const diagnostic of ['retry in 5 minutes','resets in 5m','try again in 300 seconds']){
   assert.equal((await quotaResetAt(quotaErr('codex',{diagnostic}),{now})).at,now+300000)
 }
 assert.deepEqual(await quotaResetAt(quotaErr('chatgpt',{diagnostic:'Retry-After: Sun, 20 Dec 2026 15:00:00 GMT\r\n'}),{now}),
   {at:Date.parse('2026-12-20T15:00Z'),window:'unknown',source:'retry-after'})
})

test('undated resets include the previous local day within the ten-minute grace period',async()=>{
 for(const [now,diagnostic,expected] of [
   ['2026-12-21T00:03Z','resets 23:59 UTC','2026-12-21T00:04Z'],
   ['2026-12-21T00:03Z','resets 23:53 UTC','2026-12-21T00:04Z'],
   ['2026-12-21T00:03Z','resets 23:52:59 UTC','2026-12-21T23:52:59Z'],
   ['2026-12-31T16:03Z','resets 23:59 (Asia/Shanghai)','2026-12-31T16:04Z']
 ]){
   for(const provider of ['codex','claude']){
     assert.equal((await quotaResetAt(quotaErr(provider,{diagnostic}),{now:Date.parse(now)})).at,Date.parse(expected),diagnostic)
   }
 }
})

test('reset dates, time zones and Codex diagnostic line boundaries',async()=>{
 const prev=process.env.TZ
 process.env.TZ='Europe/Stockholm'
 try{
   const morning=Date.parse('2026-12-20T05:30Z')
   for(const [suffix,expected] of [
     [' (Japan)','2026-12-20T06:00Z'],
     [' Japan','2026-12-20T06:00Z'],
     [' (Singapore)','2026-12-20T07:00Z'],
     [' Singapore','2026-12-20T07:00Z'],
     [' (Pro)','2026-12-20T14:00Z'],
     [' usage','2026-12-20T14:00Z'],
     ['\n(Japan)','2026-12-20T14:00Z'],
     ['\r\nSingapore','2026-12-20T14:00Z'],
     [' on Dec 21 (Japan)','2026-12-21T06:00Z']
   ]){
     const diagnostic='resets 3pm'+suffix
     for(const provider of ['codex','claude']){
       assert.equal((await quotaResetAt(quotaErr(provider,{diagnostic}),{now:morning})).at,
         Date.parse(expected),diagnostic)
     }
   }
   const now=Date.parse('2026-12-20T14:30Z')
   for(const [diagnostic,expected] of [
     ['resets 3pm (UTC)','2026-12-20T15:00Z'],
     ['resets 3pm UTC','2026-12-20T15:00Z'],
     ['resets 3pm GMT-5','2026-12-20T20:00Z'],
     ['resets 3pm GMT+2','2026-12-21T13:00Z'],
     ['resets 3pm (Asia/Shanghai)','2026-12-21T07:00Z'],
     ['resets 3pm Asia/Shanghai','2026-12-21T07:00Z'],
     ['Try again at 3:00 PM on Dec 25.','2026-12-25T14:00Z'],
     ['resets Dec 25, 3pm','2026-12-25T14:00Z'],
     ['resets December 25 at 3pm','2026-12-25T14:00Z'],
     ['resets Jan 1, 3pm UTC','2027-01-01T15:00Z'],
     ['resets 15:20','2026-12-20T14:31Z'],
     ['resets 15:19','2026-12-21T14:19Z'],
     ['resets at\r\n3pm UTC','2026-12-20T15:00Z']
   ]){
     for(const provider of ['codex','claude']){
       assert.equal((await quotaResetAt(quotaErr(provider,{diagnostic}),{now})).at,Date.parse(expected),diagnostic)
     }
   }
   assert.deepEqual(await quotaResetAt(quotaErr('claude',{diagnostic:'resets 3pm (Invalid/Zone)'}),{now}),NONE)
   const stderr='ERROR: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 3:03 PM.'
   for(const message of [stderr,stderr.replace('at 3:03 PM','at\n3:03 PM')]){
     for(const stdout of ['', 'src/quota.mjs','gpt-5','(UTC)','Asia/Shanghai']){
       const err=cliFailure('codex',message,stdout)
       assert.equal(err.code,'QUOTA')
       assert.equal((await quotaResetAt(err,{now:Date.parse('2026-12-20T13:30Z')})).at,Date.parse('2026-12-20T14:03Z'))
     }
   }
 }finally{
   if(prev===undefined)delete process.env.TZ
   else process.env.TZ=prev
 }
})

test('New York folds include both instants and gaps skip invalid dates',async()=>{
 for(const [now,diagnostic,expected] of [
   ['2026-11-01T05:45:00Z','resets Nov 1, 1:30am (America/New_York)','2026-11-01T06:30:00Z'],
   ['2026-11-01T05:45:00Z','resets 1:30am (America/New_York)','2026-11-01T06:30:00Z'],
   ['2026-12-20T14:30Z','resets Mar 8, 2:30am (America/New_York)','2027-03-08T07:30Z'],
   ['2026-03-08T16:30Z','resets 2:30am (America/New_York)','2026-03-09T06:30Z'],
   ['2026-11-01T05:30Z','resets 1:30am (America/New_York)','2026-11-01T05:30Z'],
   ['2026-11-01T06:30Z','resets 1:30am (America/New_York)','2026-11-01T06:30Z']
 ]){
   assert.equal((await quotaResetAt(quotaErr('claude',{diagnostic}),{now:Date.parse(now)})).at,Date.parse(expected),diagnostic+' at '+now)
 }
})
