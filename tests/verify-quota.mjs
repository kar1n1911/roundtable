import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdirSync,mkdtempSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,dirname,join} from 'node:path'
import test,{after,before,describe} from 'node:test'
import {promisify} from 'node:util'
import {agyResult} from '../src/runtime/agy.mjs'
import {build,commandFor,normalize,quotaWaiter,snapshot} from '../src/plan/build.mjs'
import {connection} from '../src/runtime/oauth.mjs'
import {resolveCommand,searchPath,systemEnv} from '../src/platform.mjs'
import {isQuotaError,quotaResetAt} from '../src/runtime/quota.mjs'
import {cliFailure,researchCall} from '../src/runtime/runtime.mjs'
import {fakeCli,removeTree} from './fixtures.mjs'

async function withFakePath(fn){
 const dir=mkdtempSync(join(tmpdir(),'rt-quota-cli-'))
 const {HOME,USERPROFILE,PATH,RT_CASE,FAKE_AGY_FAIL}=process.env
 try{
   process.env.HOME=process.env.USERPROFILE=dir
   process.env.PATH=[dir,dirname(process.execPath),PATH].filter(Boolean).join(delimiter)
   delete process.env.FAKE_AGY_FAIL
   return await fn(dir)
 }finally{
   for(const [key,value] of Object.entries({HOME,USERPROFILE,PATH,RT_CASE,FAKE_AGY_FAIL})){
     if(value===undefined)delete process.env[key]
     else process.env[key]=value
   }
   await removeTree(dir)
 }
}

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
 await withFakePath(async dir=>{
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
 })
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

test('claude quota error carries QUOTA tag, provider, model and 4000-byte tail diagnostic',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'claude',`
     process.stderr.write('HEAD_'+'x'.repeat(4200)+'\\nClaude AI usage limit reached · resets 5pm\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'claude')
       assert.equal(err.model,'claude-sonnet-4-6')
       assert.equal(err.message,'claude 额度耗尽或限流')
       assert.ok(err.message.includes('额度'))
       assert.equal(Buffer.byteLength(err.diagnostic),4000)
       assert.ok(!err.diagnostic.includes('HEAD_'))
       assert.ok(err.diagnostic.includes('Claude AI usage limit reached · resets 5pm'))
       return true
     }
   )
 })
})

test('Codex ignores echoed prompts and code but recognizes a final usage limit on either stream',async()=>{
 await withFakePath(async dir=>{
   const call=(stderr,stdout='')=>{
     fakeCli(dir,'codex',`process.stderr.write(${JSON.stringify(stderr)});process.stdout.write(${JSON.stringify(stdout)});process.exitCode=1`)
     return researchCall({runtime:'codex'},'sys','hello')
   }
   const echo='src/quota.mjs 429 rate limit\n'+'output\n'.repeat(40)
   for(const stderr of [echo+'login failed','src/quota.mjs\nconst n=429\ninvalid model','quota\nsandbox denied']){
     await assert.rejects(call(stderr),e=>!e.code&&e.message.includes('调用失败'))
   }
   await assert.rejects(call(echo+'usage limit','文'.repeat(2000)),e=>
     e.code==='QUOTA'&&!e.diagnostic.includes('rate limit')&&e.diagnostic.includes('usage limit')&&
     e.diagnostic.endsWith('文')&&!e.diagnostic.includes('�')&&Buffer.byteLength(e.diagnostic)<=8000)
   await assert.rejects(call('error',echo+'usage limit'),e=>e.code==='QUOTA'&&!e.diagnostic.includes('rate limit'))
 })
})

test('CLI unavailable models use only the configured name or the default hint',()=>{
 const cases=[
   ['codex','model_not_found'],
   ['codex','The model `raw-id` does not exist or you do not have access to it.'],
   ['codex',"The 'raw-id' model is not supported when using Codex with a ChatGPT account."],
   ['claude',"There's an issue with the selected model (raw-id). It may not exist or you may not have access to it."],
   ['claude','API Error: 404 {"type":"not_found_error","message":"model: raw-id"}'],
   ['agy','models/raw-id is not found for API version v1beta'],
   ['agy','{"status":"NOT_FOUND","message":"Unknown model raw-id"}']
 ]
 for(const [bin,text] of cases){
   for(const model of ['configured',null,undefined,'']){
     const message=model?'模型 configured 不可用，请在成员页更换模型':bin+' 默认模型不可用，请在成员页指定模型'
     for(const [stderr,out] of [[text,''],['',text]]){
       assert.throws(()=>{
         if(bin==='agy')return agyResult({out,stderr,err:Error('exit 1'),log:'',model})
         throw cliFailure(bin,stderr,out,model)
       },e=>e.message===message&&e.code===undefined&&e.diagnostic===undefined)
     }
   }
   const stderr=text+'\nRESOURCE_EXHAUSTED'
   assert.throws(()=>{
     if(bin==='agy')return agyResult({out:'',stderr,err:Error('exit 1'),log:'',model:'configured'})
     throw cliFailure(bin,stderr,'','configured')
   },e=>e.code==='QUOTA'&&e.provider===bin&&e.model===null&&e.diagnostic===(bin==='agy'?stderr+'\n':stderr))
 }
})

test('CLI unavailable model detection ignores old echoes and unrelated failures',()=>{
 const noise='line\n'.repeat(40)
 for(const [bin,text] of [
   ['codex','model_not_found\n'+noise],['codex','invalid model'],
   ['claude','404 not_found_error: file'],['claude','Invalid authentication credentials'],
   ['claude','network error, please try again']
 ]){
   assert.equal(cliFailure(bin,text,'','configured').message,bin+' 调用失败，请检查本机登录、模型和权限')
 }
 const missing='models/raw-id is not found for API version v1'
 const fail=stderr=>agyResult({out:'',stderr,err:Error('exit 1'),log:''})
 for(const text of [missing+'\n'+noise,'status: NOT_FOUND file']){
   assert.throws(()=>fail(text),{message:'agy 调用失败，请检查本机登录、模型和权限'})
 }
 assert.throws(()=>fail(missing+'\nUNAUTHENTICATED'),{message:'agy 登录失效，请检查 agy login'})
 // agy 1.6 logs this on every start, including successful calls.
 const log=join(mkdtempSync(join(tmpdir(),'rt-agylog-')),'call.log')
 writeFileSync(log,'W1226 cache.go:303] error getting token source: You are not logged into Antigravity.\n')
 const started=stderr=>()=>agyResult({out:'',stderr,err:Error('exit 1'),log,model:'configured'})
 assert.throws(started('error: invalid model selection: model x is not recognized as a known model or custom model in settings'),{message:'模型 configured 不可用，请在成员页更换模型'})
 assert.throws(started('boom'),{message:'agy 调用失败，请检查本机登录、模型和权限'})
 assert.throws(started('You are not logged into Antigravity.'),{message:'agy 登录失效，请检查 agy login'})
 assert.throws(()=>fail(missing+'\nPrint mode: soft-denying tool confirmation "Bash"'),{code:'AGY_BASH_DENIED'})
})

test('CLI quota context and combined UTF-8 diagnostic budget',()=>{
 for(const msg of ['insufficient_quota','quota exceeded','quota exhausted','exceeded your current quota','HTTP 429','status 429','429 Too Many Requests','Too Many Requests','RESOURCE_EXHAUSTED','rate limit']){
   assert.equal(cliFailure('codex','error',msg).code,'QUOTA',msg)
 }
 const err=cliFailure('codex','文'.repeat(3000)+' usage limit','文'.repeat(3000))
 assert.equal(err.code,'QUOTA')
 assert.ok(Buffer.byteLength(err.diagnostic)<=8000)
 assert.ok(!err.diagnostic.includes('�'))
 assert.ok(err.diagnostic.includes('usage limit\n文'))
})

test('codex quota error combines stderr and stdout and supports nullable model',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'codex',`
     process.stderr.write('HTTP 429')
     process.stdout.write('You hit your rate limit, try again in 45 minutes\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'codex',model:'gpt-5.2-codex'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'codex')
       assert.equal(err.model,'gpt-5.2-codex')
       assert.equal(err.message,'codex 额度耗尽或限流')
       assert.ok(err.message.includes('额度'))
       assert.ok(err.diagnostic.includes('HTTP 429'))
       assert.ok(err.diagnostic.includes('try again in 45 minutes'))
       return true
     }
   )
   await assert.rejects(
     ()=>researchCall({runtime:'codex'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'codex')
       assert.equal(err.model,null)
       return true
     }
   )
 })
})

test('agy quota error preserves message and attaches QUOTA metadata and model',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'agy',`
     const fs=require('node:fs')
     const idx=process.argv.indexOf('--log-file')
     if(idx>=0&&process.argv[idx+1]){
       fs.writeFileSync(process.argv[idx+1],'EARLY_'+'y'.repeat(4200)+'\\nError: RESOURCE_EXHAUSTED: quota exceeded\\n')
     }
     process.stderr.write('agy request failed')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'agy')
       assert.equal(err.model,'gemini-2.5-pro')
       assert.equal(err.message,'agy 服务限流或额度不足，请稍后重试')
       assert.ok(err.message.includes('额度'))
       assert.equal(err.diagnostic.length,4000)
       assert.ok(!err.diagnostic.includes('EARLY_'))
       assert.ok(err.diagnostic.includes('RESOURCE_EXHAUSTED: quota exceeded'))
       return true
     }
   )
 })
 for(const sample of ['Quota exceeded for quota metric','429 Too Many Requests']){
   assert.throws(
     ()=>agyResult({out:'',stderr:sample,err:Error('exit 1'),log:''}),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'agy')
       assert.equal(err.message,'agy 服务限流或额度不足，请稍后重试')
       assert.ok(err.diagnostic.includes(sample))
       return true
     }
   )
 }
})

test('non-quota CLI failures and normal quota-mentioning replies keep original behavior',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'claude',`
     process.stderr.write('Error: Invalid authentication credentials\\n')
     process.exit(1)
   `)
   fakeCli(dir,'codex',`
     process.stderr.write('Fatal: unknown option --invalid\\n')
     process.exit(1)
   `)
   fakeCli(dir,'agy',`
     process.stderr.write('UNAUTHENTICATED: not logged in\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello'),
     err=>err.message==='claude 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
   )
   await assert.rejects(
     ()=>researchCall({runtime:'codex',model:'gpt-5.2-codex'},'sys','hello'),
     err=>err.message==='codex 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
   )
   await assert.rejects(
     ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
     err=>err.message==='agy 登录失效，请检查 agy login'&&err.code===undefined
   )

   fakeCli(dir,'claude',`
     process.stdout.write('{"op":"say","body":"handle 429 quota exceeded and RESOURCE_EXHAUSTED"}')
   `)
   const reply=await researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello')
   assert.ok(reply.includes('RESOURCE_EXHAUSTED'))
 })
})

test('agy stdout mentioning RESOURCE_EXHAUSTED is not misclassified as QUOTA when stderr and log are normal',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'agy',`
     const fs=require('node:fs')
     const idx=process.argv.indexOf('--log-file')
     if(idx>=0&&process.argv[idx+1])fs.writeFileSync(process.argv[idx+1],'INFO completed normally\\n')
     process.stdout.write('{"op":"say","body":"discussing RESOURCE_EXHAUSTED, quota exceeded, too many requests"}')
   `)
   const okReply=await researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello')
   assert.ok(okReply.includes('RESOURCE_EXHAUSTED'))

   fakeCli(dir,'agy',`
     const fs=require('node:fs')
     const idx=process.argv.indexOf('--log-file')
     if(idx>=0&&process.argv[idx+1])fs.writeFileSync(process.argv[idx+1],'ERROR unexpected tool failure\\n')
     process.stderr.write('agy exited unexpectedly\\n')
     process.stdout.write('partial output mentioning RESOURCE_EXHAUSTED, quota exceeded, and too many requests\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
     err=>err.message==='agy 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
   )
 })
 assert.throws(
   ()=>agyResult({out:'RESOURCE_EXHAUSTED and too many requests',stderr:'plain failure',err:Error('exit 1'),log:''}),
   err=>err.message==='agy 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
 )
})

test('codex and claude generic network try-again or bare resets errors are not QUOTA, while timed resets/try-again remain QUOTA',async()=>{
 await withFakePath(async dir=>{
   for(const runtime of ['codex','claude']){
     fakeCli(dir,runtime,`
       process.stderr.write('network error, please try again\\n')
       process.exit(1)
     `)
     await assert.rejects(
       ()=>researchCall({runtime,model:'test-model'},'sys','hello'),
       err=>err.message===runtime+' 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
     )
     fakeCli(dir,runtime,`
       process.stderr.write('TCP connection resets during handshake\\n')
       process.exit(1)
     `)
     await assert.rejects(
       ()=>researchCall({runtime,model:'test-model'},'sys','hello'),
       err=>err.message===runtime+' 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
     )
   }
   fakeCli(dir,'codex',`
     process.stderr.write('Request throttled, please try again at 17:30\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'codex',model:'gpt-5.2-codex'},'sys','hello'),
     err=>err.code==='QUOTA'&&err.provider==='codex'
   )
   fakeCli(dir,'claude',`
     process.stderr.write('You hit your limit · resets tomorrow\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello'),
     err=>err.code==='QUOTA'&&err.provider==='claude'
   )
 })
})

test('CLI and agy timeout errors carry code TIMEOUT while preserving original messages',async()=>{
 const prevTimeout=process.env.ROUNDTABLE_CLI_TIMEOUT_MS
 process.env.ROUNDTABLE_CLI_TIMEOUT_MS='25'
 try{
   await withFakePath(async dir=>{
     for(const runtime of ['codex','claude']){
       fakeCli(dir,runtime,`setTimeout(()=>{},5000)`)
       await assert.rejects(
         ()=>researchCall({runtime,model:'test-model'},'sys','hello'),
         err=>err.code==='TIMEOUT'&&err.message===runtime+' 超时'
       )
     }
     fakeCli(dir,'agy',`setTimeout(()=>{},5000)`)
     await assert.rejects(
       ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
       err=>err.code==='TIMEOUT'&&err.message==='agy 超时或输出过大，请缩小任务范围'
     )
   })
 }finally{
   if(prevTimeout===undefined)delete process.env.ROUNDTABLE_CLI_TIMEOUT_MS
   else process.env.ROUNDTABLE_CLI_TIMEOUT_MS=prevTimeout
 }
 assert.throws(
   ()=>agyResult({out:'',stderr:'',err:Object.assign(Error('killed'),{killed:true}),log:''}),
   err=>err.code==='TIMEOUT'&&err.message==='agy 超时或输出过大，请缩小任务范围'
 )
 assert.throws(
   ()=>agyResult({out:'',stderr:'',err:Object.assign(Error('maxBuffer'),{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'}),log:''}),
   err=>err.code===undefined&&err.message==='agy 超时或输出过大，请缩小任务范围'
 )
})

test('OAuth stream quota codes preserve event diagnostics and other errors stay generic',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rt-quota-stream-'))
 try{
   writeFileSync(join(dir,'session.json'),JSON.stringify({refresh_token:'fake',access_token:'fake',expires:Date.now()+3600000}))
   const send=event=>connection(dir,async()=>new Response('data: '+JSON.stringify(event)+'\n\n')).respond('gpt-5','sys','hello')
   for(const event of [
     {type:'error',error:{code:'rate_limit_exceeded'}},
     {type:'response.failed',response:{error:{code:'insufficient_quota'}}},
     {type:'error',error:{code:'usage_limit',resets_in_seconds:90}},
     {type:'response.failed',response:{error:{code:'usage_limit_reached',message:'文'.repeat(2000)}}}
   ]){
     await assert.rejects(send(event),e=>{
       assert.equal(e.code,'QUOTA')
       assert.equal(e.provider,'chatgpt')
       assert.equal(e.model,'gpt-5')
       const json=JSON.stringify(event)
       assert.ok(json.startsWith(e.diagnostic))
       assert.ok(Buffer.byteLength(e.diagnostic)<=4000)
       assert.ok(Buffer.byteLength(e.diagnostic)>=Math.min(3997,Buffer.byteLength(json)))
       return true
     })
   }
   for(const type of ['error','response.failed','response.incomplete']){
     await assert.rejects(send({type,error:{code:'invalid_model'}}),e=>!e.code&&e.message==='ChatGPT 推理失败')
   }
 }finally{await removeTree(dir)}
})

test('oauth 429 throws QUOTA with retry-after and 2000-char body; other HTTP statuses stay unchanged',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rt-quota-oauth-'))
 try{
   writeFileSync(join(dir,'session.json'),JSON.stringify({
     host:'urn:uuid:00000000-0000-4000-8000-000000000000',
     client_id:'client-test',
     sub:'user-test',
     scope:'openid chatgpt.tokens.use.direct',
     refresh_token:'rt-token',
     access_token:'at-token',
     expires:Date.now()+3600000
   }))
   const longBody='{"error":{"message":"Too many requests"}}_'+'Z'.repeat(2500)
   let status=429
   const conn=connection(dir,async()=>status===429
     ?new Response(longBody,{status:429,headers:{'retry-after':'120'}})
     :new Response('upstream failure',{status})
   )

   await assert.rejects(
     ()=>conn.respond('gpt-5','sys','hello',new AbortController().signal),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'chatgpt')
       assert.equal(err.model,'gpt-5')
       assert.equal(err.message,'ChatGPT 额度耗尽或限流')
       assert.ok(err.message.includes('额度'))
       assert.ok(err.diagnostic.includes('retry-after: 120'))
       const lines=err.diagnostic.split('\n')
       assert.equal(lines[0],'retry-after: 120')
       assert.equal(lines[1],longBody.slice(0,2000))
       assert.equal(lines[1].length,2000)
       return true
     }
   )

   await assert.rejects(
     ()=>conn.models(),
     err=>err.code==='QUOTA'&&err.provider==='chatgpt'&&err.model===null&&err.message==='ChatGPT 额度耗尽或限流'
   )

   status=500
   await assert.rejects(
     ()=>conn.respond('gpt-5','sys','hello',new AbortController().signal),
     err=>err.message==='ChatGPT HTTP 500，请检查登录与额度'&&err.code===undefined
   )
   status=401
   await assert.rejects(
     ()=>conn.models(),
     err=>err.message==='ChatGPT HTTP 401，请检查登录与额度'&&err.code===undefined
   )
 }finally{
   await removeTree(dir)
 }
})

const now=Date.UTC(2026,0,1),cap=6*60*60*1000
for(const delta of [cap-30000,cap,cap+60000]){
 test('quota reset cap excludes the 60-second buffer, delta='+delta,async()=>{
  const run={},task={id:'T1'},sleeps=[]
  const {waitForReset}=quotaWaiter(run,()=>{},new AbortController().signal,{
    now:()=>now,
    quotaResetAt:async(_,ctx)=>{
      assert.equal(ctx.now,now)
      return {at:now+delta}
    },
    sleep:async ms=>{
      sleeps.push(ms)
      assert.equal(run.quota.task,task.id)
      assert.equal(Date.parse(task.quota.until),now+delta+60000)
    }
  })
  const result=waitForReset(Error('额度耗尽'),task)
  if(delta<=cap){
    assert.equal(await result,true)
    assert.deepEqual(sleeps,[delta+60000])
  }else{
    await assert.rejects(result,{message:/超过自动等待上限/,quota:true,transient:false})
    assert.deepEqual(sleeps,[])
  }
  assert.deepEqual(run,{})
  assert.deepEqual(task,{id:'T1'})
 })
}

test('provider usage, session cleanup, cache and failures',async()=>{
 await withFakePath(async home=>{
   const {readUsage}=await import('../src/runtime/usage.mjs')
   const dir=join(home,'.codex','sessions','2026','12','20')
   mkdirSync(dir,{recursive:true})
   writeFileSync(join(dir,'old.jsonl'),'old')
   const common=`
     const fs=require('node:fs'),path=require('node:path')
     const home=process.env.HOME,args=process.argv.slice(2)
     fs.appendFileSync(path.join(home,'calls'),'x')
     if(process.env.RT_CASE==='fail')process.exit(1)
     if(process.env.RT_CASE==='invalid'){console.log('unavailable');return}
   `
   fakeCli(home,'agy',common+String.raw`
     if(args.join(' ')!=='usage')process.exit(2)
     console.log('Gemini Models\tFive Hour Limit Remaining\t100%\t2026-12-21T00:46:45Z')
     console.log('Gemini Models\tWeekly Limit Remaining\t50%\t2026-12-26T20:06:09Z')
     console.log('Claude and GPT models\tFive Hour Limit Remaining\t12%')
     console.log('Claude and GPT models\tWeekly Limit Remaining\t65%\t2026-12-26T20:06:09Z')
   `)
   fakeCli(home,'claude',common+`
     if(!fs.readFileSync(0,'utf8').trim()||args.join(' ')!=='-p --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --model claude-haiku-5-5')process.exit(2)
     console.log('noise')
     console.log(JSON.stringify({type:'rate_limit_event',rate_limit_info:{unifiedWindows:{
       five_hour:{utilization:0.75,resetsAt:1800000000},seven_day:{utilization:0.4,resetsAt:1800050000}
     }}}))
     console.log(JSON.stringify({type:'result'}))
   `)
   fakeCli(home,'codex',common+String.raw`
     if(args.join(' ')!=='exec --skip-git-repo-check --sandbox read-only -c model_reasoning_effort="low" Reply with just: ok')process.exit(2)
     if(process.env.RT_CASE==='limit'){console.error('try again at 18:30 UTC');process.exit(1)}
     const dir=path.join(home,'.codex','sessions','2026','12','20')
     const id='00000000-0000-4000-8000-000000000001'
     const line=(limit_id,used_percent)=>JSON.stringify({payload:{rate_limits:{limit_id,
       primary:{used_percent:20,resets_at:1800000000},secondary:{used_percent,resets_at:1800050000}}}})
     if(process.env.RT_CASE==='unrelated'){
       fs.writeFileSync(path.join(dir,'unrelated.jsonl'),line('codex',95))
       return
     }
     if(process.env.RT_CASE==='quiet'){
       const message=JSON.stringify({payload:{type:'user_message',message:args.at(-1)}})
       fs.writeFileSync(path.join(dir,'quiet.jsonl'),message+'\n'+line('codex',10))
       return
     }
     console.error('session id: '+id)
     fs.writeFileSync(path.join(dir,'rollout-'+id+'.jsonl'),[line('codex',50),line('codex',85),line('other',95),'bad'].join('\n'))
     fs.writeFileSync(path.join(dir,'other.jsonl'),line('codex',99))
   `)

   let now=Date.UTC(2026,11,20,12)
   const read=(runtime,model)=>readUsage({runtime,model},{now})
   const calls=()=>readFileSync(join(home,'calls'),'utf8').length
   process.env.RT_CASE='ok'
   const gemini={remaining:50,resetAt:Date.parse('2026-12-26T20:06:09Z')}
   assert.deepEqual(await Promise.all([read('agy'),read('agy','gemini-pro')]),[gemini,gemini])
   assert.equal(calls(),1)
   for(const model of ['claude-x','gpt-x'])assert.deepEqual(await read('agy',model),{remaining:12,resetAt:null})
   assert.equal(calls(),2)
   assert.deepEqual(await read('claude'),{remaining:25,resetAt:1800000000000})
   const codex={remaining:15,resetAt:1800050000000}
   assert.deepEqual(await read('codex'),codex)
   assert.deepEqual(readdirSync(dir).sort(),['old.jsonl','other.jsonl'])
   assert.equal(await read('local'),null)
   now+=599999
   assert.deepEqual(await read('codex'),codex)
   assert.equal(calls(),4)
   now++
   process.env.RT_CASE='limit'
   assert.deepEqual(await read('codex'),{remaining:0,resetAt:Date.UTC(2026,11,20,18,30)})
   now+=600000
   process.env.RT_CASE='quiet'
   assert.deepEqual(await read('codex'),{remaining:80,resetAt:1800000000000})
   assert.deepEqual(readdirSync(dir).sort(),['old.jsonl','other.jsonl'])
   now+=600000
   process.env.RT_CASE='unrelated'
   assert.equal(await read('codex'),null)
   assert.deepEqual(readdirSync(dir).sort(),['old.jsonl','other.jsonl','unrelated.jsonl'])
   for(const mode of ['fail','invalid']){
     now+=600000
     process.env.RT_CASE=mode
     for(const runtime of ['agy','claude','codex'])assert.equal(await read(runtime),null)
   }
   assert.equal(calls(),13)
 })
})

describe('quota plan',()=>{
 const exec=promisify(execFile)
 const pathEnv=searchPath()

 async function git(cwd,...args){
   const [exe,argv]=resolveCommand(
     'git',
     ['-c','core.hooksPath=/dev/null','-c','user.name=Verify','-c','user.email=verify@localhost',...args],
     pathEnv
   )
   await exec(exe,argv,{
     cwd,
     windowsHide:true,
     env:{
       ...systemEnv(),
       HOME:cwd,
       PATH:pathEnv,
       LANG:'en_US.UTF-8',
       CI:'true',
       GIT_TERMINAL_PROMPT:'0',
       GIT_CONFIG_NOSYSTEM:'1',
       GIT_CONFIG_GLOBAL:'/dev/null'
     }
   })
 }

 function quotaError(overrides={}){
   const {message='Claude 额度已用尽，请稍后重试',...rest}=overrides
   return Object.assign(Error(message),{
     code:'QUOTA',
     provider:'claude',
     model:'claude-sonnet-4-6',
     diagnostic:'5-hour limit reached · resets 3pm',
     ...rest
   })
 }

 function deferred(){
   let resolve,reject
   const promise=new Promise((res,rej)=>{resolve=res;reject=rej})
   return {promise,resolve,reject}
 }

 let root=''
 let baseSnap=null

 before(async()=>{
   root=realpathSync(mkdtempSync(join(tmpdir(),'verify-quota-plan-')))
   const repo=join(root,'fixture-repo')
   mkdirSync(repo,{recursive:true})
   writeFileSync(join(repo,'app.mjs'),'export const value = 1\n')
   writeFileSync(join(repo,'extra.mjs'),'export const extra = 1\n')
   writeFileSync(
     join(repo,'app.test.mjs'),
     [
       "import test from 'node:test'",
       "import assert from 'node:assert/strict'",
       "import {value} from './app.mjs'",
       "import {extra} from './extra.mjs'",
       "test('exports are positive integers',()=>{",
       '  assert.equal(typeof value,"number")',
       '  assert.ok(value>=1)',
       '  assert.equal(typeof extra,"number")',
       '  assert.ok(extra>=1)',
       '})',
       ''
     ].join('\n')
   )
   await git(repo,'init','-q','-b','main')
   await git(repo,'add','.')
   await git(repo,'commit','-qm','init')
   baseSnap=await snapshot(repo)
 })

 after(async()=>{
   if(root)await removeTree(root)
 })

 function createRun(label,taskOverrides={},extraOpts={}){
   const people=extraOpts.people??[
     {who:'claude',role:'skeptic',runtime:'orca-chat'},
     {who:'auditor',role:'auditor',runtime:'orca-chat'}
   ]
   const tasks=extraOpts.tasks??[{
     id:'T1',
     title:'更新导出常量',
     acceptance:'更新 app.mjs 并通过 node --test',
     files:['app.mjs'],
     inputs:[],
     deps:[],
     owner:'claude',
     ...taskOverrides
   }]
   const plan=normalize({
     goal:'验证计划执行遇到额度耗尽时等待重置后自动续跑',
     constraints:'不启动真实 CLI，等待与时钟全部注入',
     tasks
   },people)
   return {
     id:'run-'+label,
     dir:join(root,'run-'+label),
     status:'running',
     calls:0,
     history:[],
     thread:[],
     proposals:[],
     spec:{
       repo:baseSnap.repo,
       base:baseSnap.base,
       people,
       plan,
       command:commandFor('node')
     },
     tasks:plan.tasks.map(t=>({...t,state:'pending',attempt:0,turn:0}))
   }
 }

 test('额度耗尽且重置时间在上限内：写入并保存 quota/error，等待重置+60秒后清除并续跑成功，attempt 不增加',async()=>{
   const run=createRun('wait-and-resume')
   const controller=new AbortController()
   const nowMs=new Date(2026,11,20,13,30,0,0).getTime()
   const expectedResetMs=new Date(2026,11,20,15,0,0,0).getTime()
   const expectedWaitMs=expectedResetMs-nowMs+60000
   const expectedUntilIso=new Date(nowMs+expectedWaitMs).toISOString()

   const saves=[]
   const save=r=>saves.push(structuredClone(r))

   const sleeps=[]
   let duringWaitLive=null
   let duringWaitSaved=null
   let afterWaitLive=null
   let afterWaitSaved=null
   let implementCalls=0

   const ask=async(_member,_hint,payload)=>{
     if(payload.op==='implement'){
       implementCalls++
       if(implementCalls===1){
         throw quotaError({diagnostic:'5-hour limit reached · resets 3pm'})
       }
       afterWaitLive=structuredClone(run)
       afterWaitSaved=saves.at(-1)
       return {files:[{path:'app.mjs',content:'export const value = 2\n'}]}
     }
     if(payload.op==='review'){
       return {approved:true,reason:'实现与测试均通过'}
     }
     throw Error('unexpected op '+payload.op)
   }

   const sleep=async(ms,_val,opts)=>{
     sleeps.push({ms,hasSignal:opts?.signal===controller.signal})
     duringWaitLive=structuredClone(run)
     duringWaitSaved=saves.at(-1)
   }

   await build(run,save,controller.signal,ask,{now:()=>nowMs,sleep})

   assert.equal(implementCalls,2)
   assert.deepEqual(sleeps,[{ms:expectedWaitMs,hasSignal:true}])

   // 等待期间 t.quota、t.error 与 run.quota 已写入并已保存
   const expectedTaskQuota={until:expectedUntilIso,window:'five-hour',source:'message'}
   assert.deepEqual(duringWaitLive.tasks[0].quota,expectedTaskQuota)
   assert.equal(duringWaitLive.tasks[0].error,'额度耗尽，约 15:01 自动继续')
   assert.deepEqual(duringWaitLive.quota,{...expectedTaskQuota,task:'T1'})
   assert.deepEqual(duringWaitSaved.tasks[0].quota,expectedTaskQuota)
   assert.equal(duringWaitSaved.tasks[0].error,'额度耗尽，约 15:01 自动继续')
   assert.deepEqual(duringWaitSaved.quota,{...expectedTaskQuota,task:'T1'})

   // 等待结束后立即清除并已保存，再进入重试调用
   assert.equal(afterWaitLive.tasks[0].quota,undefined)
   assert.equal(afterWaitLive.tasks[0].error,undefined)
   assert.equal(afterWaitLive.quota,undefined)
   assert.equal(afterWaitSaved.tasks[0].quota,undefined)
   assert.equal(afterWaitSaved.tasks[0].error,undefined)
   assert.equal(afterWaitSaved.quota,undefined)

   // 任务最终成功且 attempt 未增加
   assert.equal(run.status,'done')
   assert.equal(run.tasks[0].state,'integrated')
   assert.equal(run.tasks[0].attempt,1)
   assert.equal(run.tasks[0].quota,undefined)
   assert.equal(run.tasks[0].error,undefined)
   assert.equal(run.quota,undefined)
 })

 test('跨天实现和复核等待落盘，单次调用最多等待 3 次，然后调度器换人补救',async()=>{
   const runOk=createRun('three-waits-cross-day',{owner:''})
   const nowMs=new Date(2026,11,20,23,0,0,0).getTime()
   const resetMs=new Date(2026,11,21,1,0,0,0).getTime()
   const expectedWait=resetMs-nowMs+60000
   const savesOk=[]
   const reviewQuotaSnapshots=[]
   const taskErrorSnapshots=[]
   const sleepsOk=[]
   let reviewCalls=0
   let implCalls=0

   await build(
     runOk,
     r=>savesOk.push(structuredClone(r)),
     new AbortController().signal,
     async(member,_hint,payload)=>{
       if(payload.op==='implement'){
         implCalls++
         if(implCalls<=3)throw quotaError()
         if(implCalls<=5)throw Error('network ECONNRESET')
         return {files:[{path:'app.mjs',content:'export const value = 3\n'}]}
       }
       if(payload.op==='review'){
         if(++reviewCalls===1)throw quotaError()
         return {approved:true,reason:'通过'}
       }
       throw Error('unexpected op '+payload.op)
     },
     {
       now:nowMs,
       quotaResetAt:async()=>({at:resetMs,window:'five-hour',source:'agy usage'}),
       sleep:async ms=>{
         sleepsOk.push(ms)
         if(reviewCalls)reviewQuotaSnapshots.push(savesOk.at(-1))
         else if(runOk.tasks[0].quota)taskErrorSnapshots.push(runOk.tasks[0].error)
       }
     }
   )

   assert.deepEqual(sleepsOk,[expectedWait,expectedWait,expectedWait,60000,180000,expectedWait])
   assert.equal(reviewQuotaSnapshots.length,1)
   assert.equal(reviewQuotaSnapshots[0].quota.task,'T1')
   assert.equal(reviewQuotaSnapshots[0].tasks[0].error,'额度耗尽，约 12月21日 01:01 自动继续')
   assert.deepEqual(taskErrorSnapshots,[
     '额度耗尽，约 12月21日 01:01 自动继续',
     '额度耗尽，约 12月21日 01:01 自动继续',
     '额度耗尽，约 12月21日 01:01 自动继续'
   ])
   assert.equal(runOk.status,'done')
   assert.equal(runOk.tasks[0].attempt,1)
   assert.equal(runOk.quota,undefined)
   assert.equal(runOk.error,undefined)

   // The fourth quota error leaves call() and is handled by the scheduler.
   const run=createRun('four-waits')
   const sleeps=[]
   let clock=nowMs
   await build(run,()=>{},new AbortController().signal,async(member,_hint,{op})=>{
     if(op==='review')return {approved:true,reason:'ok'}
     if(member.who==='claude')throw quotaError()
     return {files:[{path:'app.mjs',content:'export const value = 5'}]}
   },{
     now:()=>clock,quotaResetAt:async()=>({at:resetMs}),
     sleep:async ms=>{sleeps.push(ms);if(sleeps.length>3)clock+=ms}
   })
   assert.deepEqual(sleeps,[expectedWait,expectedWait,expectedWait,resetMs-nowMs])
   assert.equal(run.tasks[0].worker,'auditor')
   assert.equal(run.tasks[0].attempt,1)
   assert.equal(run.status,'done')
   assert.equal(run.quota,undefined)
 })

 test('重置时间超过 6 小时上限：不等待、不走 60/180 秒重试，直接受阻且错误包含重置时间',async()=>{
   const run=createRun('exceed-max-wait')
   const nowMs=new Date(2026,11,20,10,0,0,0).getTime()
   const resetMs=new Date(2026,11,23,14,5,0,0).getTime()
   const resetEpochSec=Math.floor(resetMs/1000)
   const sleeps=[]
   let calls=0

   const expectedMsg='额度耗尽，约 12月23日 14:05 重置，超过自动等待上限，届时可在计划页继续'

   await assert.rejects(
     build(
       run,
       ()=>{},
       new AbortController().signal,
       async(_member,_hint,payload)=>{
         if(payload.op==='implement'){
           calls++
           throw quotaError({diagnostic:`Weekly limit reached | ${resetEpochSec}`})
         }
         return {approved:true,reason:'ok'}
       },
       {
         now:()=>nowMs,
         sleep:async ms=>{sleeps.push(ms)}
       }
     ),
     err=>err?.message===expectedMsg
   )

   assert.equal(calls,1)
   assert.deepEqual(sleeps,[])
   assert.equal(run.tasks[0].state,'blocked')
   assert.equal(run.tasks[0].attempt,1)
   assert.equal(run.tasks[0].error,expectedMsg)
   assert.equal(run.tasks[0].quota,undefined)
   assert.equal(run.quota,undefined)
 })

 test('quotaResetAt 返回 at 为空时：退回原有 60/180 秒瞬时重试路径',async()=>{
   const run=createRun('unknown-reset-fallback')
   const nowMs=new Date(2026,11,20,12,0,0,0).getTime()
   const sleeps=[]
   const duringRetry=[]
   let implCalls=0

   await build(
     run,
     ()=>{},
     new AbortController().signal,
     async(_member,_hint,payload)=>{
       if(payload.op==='implement'){
         implCalls++
         if(implCalls<=2){
           throw quotaError({diagnostic:'rate_limit_error: quota exhausted without timestamp'})
         }
         return {files:[{path:'app.mjs',content:'export const value = 4\n'}]}
       }
       if(payload.op==='review')return {approved:true,reason:'通过'}
       throw Error('unexpected op '+payload.op)
     },
     {
       now:()=>nowMs,
       sleep:async ms=>{
         sleeps.push(ms)
         duringRetry.push({quota:run.tasks[0].quota,runQuota:run.quota,error:run.tasks[0].error})
       }
     }
   )

   assert.equal(implCalls,3)
   assert.deepEqual(sleeps,[60000,180000])
   assert.deepEqual(duringRetry,[
     {quota:undefined,runQuota:undefined,error:'限流或网络中断，60 秒后重试（第 1 次）'},
     {quota:undefined,runQuota:undefined,error:'限流或网络中断，180 秒后重试（第 2 次）'}
   ])
   assert.equal(run.status,'done')
   assert.equal(run.tasks[0].state,'integrated')
   assert.equal(run.tasks[0].attempt,1)
 })

 test('停止信号能立即中断额度等待（覆盖缺省 timers/promises sleep）',async()=>{
   const run=createRun('abort-during-wait')
   const controller=new AbortController()
   const nowMs=new Date(2026,11,20,12,0,0,0).getTime()
   const resetMs=nowMs+2*3600*1000
   let sawQuotaSaved=false
   let implCalls=0

   const save=r=>{
     if(r.tasks[0]?.quota&&!sawQuotaSaved){
       sawQuotaSaved=true
       setImmediate(()=>controller.abort())
     }
   }

   const started=Date.now()
   await assert.rejects(
     build(
       run,
       save,
       controller.signal,
       async(_member,_hint,payload)=>{
         if(payload.op==='implement'){
           implCalls++
           throw quotaError()
         }
         return {approved:true,reason:'ok'}
       },
       {
         now:()=>nowMs,
         quotaResetAt:async()=>({at:resetMs,window:'five-hour',source:'message'})
       }
     ),
     err=>err?.name==='AbortError'
   )
   const elapsed=Date.now()-started

   assert.equal(sawQuotaSaved,true)
   assert.equal(implCalls,1)
   assert.ok(elapsed<5000,`abort should finish immediately, took ${elapsed}ms`)
   assert.equal(run.tasks[0].quota,undefined)
   assert.equal(run.tasks[0].error,undefined)
   assert.equal(run.quota,undefined)
 })

 test('并行任务交错结束额度等待（后进先出）：后进入者先结束时回退前者的 run.quota，全部结束后 run.quota 清除并落盘',async()=>{
   const people=[
     {who:'claude',role:'skeptic',runtime:'orca-chat'},
     {who:'codex',role:'architect',runtime:'orca-chat'},
     {who:'auditor',role:'auditor',runtime:'orca-chat'}
   ]
   const tasks=[
     {
       id:'T1',
       title:'更新 app.mjs',
       acceptance:'更新 app.mjs 并通过测试',
       files:['app.mjs'],
       inputs:[],
       deps:[],
       owner:'claude'
     },
     {
       id:'T2',
       title:'更新 extra.mjs',
       acceptance:'更新 extra.mjs 并通过测试',
       files:['extra.mjs'],
       inputs:[],
       deps:[],
       owner:'codex'
     }
   ]
   const run=createRun('parallel-tasks-lifo',{},{people,tasks})
   const nowMs=new Date(2026,11,20,13,0,0,0).getTime()
   const resetT1=new Date(2026,11,20,16,0,0,0).getTime()
   const resetT2=new Date(2026,11,20,15,0,0,0).getTime()
   const waitT1=resetT1-nowMs+60000
   const waitT2=resetT2-nowMs+60000
   const expectedQuotaT1={until:new Date(nowMs+waitT1).toISOString(),window:'five-hour',source:'message'}
   const expectedQuotaT2={until:new Date(nowMs+waitT2).toISOString(),window:'weekly',source:'message'}

   const saves=[]
   const t1EnteredSleep=deferred()
   const t2EnteredSleep=deferred()
   const releaseT1=deferred()
   const releaseT2=deferred()
   const t2Integrated=deferred()

   const save=r=>{
     const snap=structuredClone(r)
     saves.push(snap)
     if(snap.tasks.find(x=>x.id==='T2')?.state==='integrated')t2Integrated.resolve()
   }

   let t1Calls=0
   let t2Calls=0
   let liveQuotaRefAtT1Enter=null
   let liveQuotaRefWhenT2Resumed=null
   let snapAfterT1Enter=null
   let snapAfterT2Enter=null
   let snapWhenT2Resumed=null
   let snapWhenT1Resumed=null

   const ask=async(_member,_hint,payload)=>{
     if(payload.op==='implement'&&payload.task.id==='T1'){
       t1Calls++
       if(t1Calls===1)throw quotaError({diagnostic:'5-hour limit reached · resets 4pm'})
       snapWhenT1Resumed={live:structuredClone(run),saved:saves.at(-1)}
       return {files:[{path:'app.mjs',content:'export const value = 10\n'}]}
     }
     if(payload.op==='implement'&&payload.task.id==='T2'){
       t2Calls++
       if(t2Calls===1){
         await t1EnteredSleep.promise
         throw quotaError({diagnostic:'Weekly limit reached · resets 3pm'})
       }
       liveQuotaRefWhenT2Resumed=run.quota
       snapWhenT2Resumed={live:structuredClone(run),saved:saves.at(-1)}
       return {files:[{path:'extra.mjs',content:'export const extra = 20\n'}]}
     }
     if(payload.op==='review')return {approved:true,reason:'通过'}
     throw Error('unexpected op '+payload.op)
   }

   const sleep=async ms=>{
     if(ms===waitT1){
       liveQuotaRefAtT1Enter=run.quota
       snapAfterT1Enter={live:structuredClone(run),saved:saves.at(-1)}
       t1EnteredSleep.resolve()
       await releaseT1.promise
       return
     }
     if(ms===waitT2){
       snapAfterT2Enter={live:structuredClone(run),saved:saves.at(-1)}
       t2EnteredSleep.resolve()
       await releaseT2.promise
       return
     }
     throw Error('unexpected sleep ms '+ms)
   }

   const buildPromise=build(run,save,new AbortController().signal,ask,{now:()=>nowMs,sleep})

   await t2EnteredSleep.promise
   // T1 先进入等待，随后 T2 进入等待并覆盖 run.quota 为最近一次等待 T2
   assert.deepEqual(snapAfterT1Enter.live.quota,{...expectedQuotaT1,task:'T1'})
   assert.deepEqual(snapAfterT1Enter.saved.quota,{...expectedQuotaT1,task:'T1'})
   assert.deepEqual(snapAfterT2Enter.live.quota,{...expectedQuotaT2,task:'T2'})
   assert.deepEqual(snapAfterT2Enter.saved.quota,{...expectedQuotaT2,task:'T2'})
   assert.deepEqual(snapAfterT2Enter.live.tasks[0].quota,expectedQuotaT1)
   assert.deepEqual(snapAfterT2Enter.live.tasks[1].quota,expectedQuotaT2)

   // T2 先结束等待（LIFO）：T2 自身 quota/error 清除，run.quota 回退为仍在等待的 T1
   releaseT2.resolve()
   await t2Integrated.promise
   assert.equal(snapWhenT2Resumed.live.tasks[1].quota,undefined)
   assert.equal(snapWhenT2Resumed.live.tasks[1].error,undefined)
   assert.deepEqual(snapWhenT2Resumed.live.tasks[0].quota,expectedQuotaT1)
   assert.equal(snapWhenT2Resumed.live.tasks[0].error,'额度耗尽，约 16:01 自动继续')
   assert.deepEqual(snapWhenT2Resumed.live.quota,{...expectedQuotaT1,task:'T1'})
   assert.equal(liveQuotaRefWhenT2Resumed,liveQuotaRefAtT1Enter)
   assert.deepEqual(snapWhenT2Resumed.saved.quota,{...expectedQuotaT1,task:'T1'})
   // T2 完成审查而 T1 仍在等待期间，落盘的 run.quota 依然保持 T1
   assert.deepEqual(saves.at(-1).quota,{...expectedQuotaT1,task:'T1'})

   // T1 后结束等待：T1 与 run.quota 全部清除并落盘，直至构建完成不残留
   releaseT1.resolve()
   await buildPromise

   assert.equal(snapWhenT1Resumed.live.tasks[0].quota,undefined)
   assert.equal(snapWhenT1Resumed.live.tasks[0].error,undefined)
   assert.equal(snapWhenT1Resumed.live.quota,undefined)
   assert.equal(snapWhenT1Resumed.saved.quota,undefined)

   assert.equal(run.status,'done')
   assert.equal(run.quota,undefined)
   assert.equal(run.error,undefined)
   assert.equal(saves.at(-1).quota,undefined)
   assert.equal(saves.at(-1).error,undefined)
   for(const t of run.tasks){
     assert.equal(t.state,'integrated')
     assert.equal(t.attempt,1)
     assert.equal(t.quota,undefined)
     assert.equal(t.error,undefined)
   }
 })

 test('并行复核等待按完成顺序恢复上一条额度记录，最后清除并落盘',async()=>{
   const people=['A','B','C','D'].map(who=>({who,runtime:'orca-chat'}))
   const tasks=['app','extra'].map((name,i)=>({
     id:name,title:name,acceptance:'ok',files:[name+'.mjs'],owner:people[i].who
   }))
   const run=createRun('review-lifo',{},{people,tasks})
   const now=Date.now(),first=deferred(),second=deferred(),release=deferred()
   const seen=new Set(),saves=[]
   let firstId
   const ask=async(member,hint,{op,task})=>{
     if(op==='implement')return {files:[{path:task.files[0],content:'export const '+(task.id==='app'?'value':'extra')+' = 9'}]}
     assert.equal(op,'review')
     if(!seen.has(task.id)){
       seen.add(task.id)
       firstId??=task.id
       if(firstId!==task.id)await first.promise
       throw quotaError({id:task.id})
     }
     return {approved:true,reason:'ok'}
   }
   await build(run,r=>{
     saves.push(structuredClone(r))
     if(r.tasks.some(t=>t.id!==firstId&&t.state==='integrated'))release.resolve()
   },new AbortController().signal,ask,{
     now,quotaResetAt:async e=>({at:now+(firstId===e.id?120000:60000)}),
     sleep:async ms=>{
       if(ms===180000){first.resolve();await second.promise;await release.promise}
       else second.resolve()
     }
   })
   const both=saves.findIndex(r=>r.tasks.every(t=>t.quota))
   assert.ok(both>=0)
   assert.notEqual(saves[both].quota.task,firstId)
   assert.ok(saves.slice(both).some(r=>r.quota?.task===firstId&&r.tasks.some(t=>t.state==='integrated')))
   assert.equal(saves.at(-1).quota,undefined)
   assert.ok(saves.at(-1).tasks.every(t=>!t.quota&&!t.error))
 })

 test('调度器等待可中止，落盘的唤醒时间来自最后一次额度错误',async()=>{
   const run=createRun('scheduler-abort')
   const controller=new AbortController(),now=Date.now(),at=now+120000
   let saved,calls=0
   await assert.rejects(build(run,r=>{saved=structuredClone(r)},controller.signal,async(member,hint,{op})=>{
     if(op==='review')return {approved:true,reason:'ok'}
     if(member.who==='claude'){calls++;throw quotaError()}
     return {files:[{path:'app.mjs',content:'export const value = 7'}]}
   },{
     now,quotaResetAt:async()=>({at}),
     sleep:async ms=>{
       if(ms===at-now){
         controller.abort()
         await new Promise(()=>{})
       }
     }
   }),{name:'AbortError'})
   assert.equal(calls,4)
   assert.equal(saved.sched.status,'waiting')
   assert.equal(saved.sched.wakeAt,at)
   assert.equal(saved.tasks[0].state,'review')
   assert.equal(saved.quota,undefined)
 })
})
