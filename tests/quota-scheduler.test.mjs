import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QuotaScheduler, RateLimitError, compactEvidence, estimateInputTokens } from '../src/quota-scheduler.mjs';

async function fixture(t, policy = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sentinel-quota-test-'));
  let time = 100_000;
  const opts = { stateFile: join(dir, 'state.json'), providerScope: 'test', now: () => time, ...policy };
  let s = await QuotaScheduler.open(opts);
  t.after(async () => { await s.close(); await rm(dir, { recursive:true, force:true }); });
  return { get s() { return s; }, opts, tick: ms => { time += ms; },
    reopen: async (extras = {}) => { await s.close(); s = await QuotaScheduler.open({ ...opts, ...extras }); return s; } };
}
const ai = (id, tokens = 100_000) => ({ id, kind: 'model', estimatedInputTokens: tokens, replaySafe:true });
test('within window reservations throttle without blocking deterministic work', async t => {
  const f = await fixture(t);
  for (const id of ['one','two','three']) await f.s.enqueue(ai(id));
  await f.s.enqueue({id:'local',kind:'deterministic',replaySafe:true});
  const handle = async () => ({ inputTokens: 80_000 });
  await f.s.runNext(handle); await f.s.runNext(handle);
  assert.equal((await f.s.runNext(handle)).jobId,'local');
  assert.equal((await f.s.runNext(handle)).status,'waiting');
  f.tick(60_000);
  assert.equal((await f.s.runNext(handle)).jobId,'three');
  assert.equal(f.s.report().accountedInputTokens,300_000);
});
test('provider cooldown and completed jobs survive restart', async t => {
  const f = await fixture(t);
  await f.s.enqueue(ai('model',10_000));
  await f.s.enqueue({id:'local',kind:'deterministic',replaySafe:true});
  await f.s.runNext(async () => { throw new RateLimitError(65_000); });
  await f.s.runNext(async () => {});
  assert.equal((await f.s.runNext(async () => {})).wakeAt,165_000);
  await f.reopen();
  f.tick(65_000);
  assert.equal((await f.s.runNext(async () => ({inputTokens:12_000}))).status,'completed');
  assert.equal((await f.s.runNext(async () => assert.fail())).status,'idle');
  assert.equal(f.s.report().rateLimits,1);
  assert.equal(f.s.report().accountedInputTokens,22_000);
  assert.equal(f.s.report().deterministicCalls,1);
});
test('oversized requests and total request budget fail closed', async t => {
  const f = await fixture(t,{maxModelCalls:1});
  await f.s.enqueue(ai('oversized',201_000));
  await f.s.enqueue(ai('allowed',1000)); await f.s.enqueue(ai('second',1000));
  assert.equal((await f.s.runNext(async () => ({}))).jobId,'allowed');
  assert.equal((await f.s.runNext(async () => assert.fail())).status,'idle');
  assert.equal(f.s.report().jobs.blocked,2);
});
test('retry budget and unknown mutation outcome', async t => {
  const f = await fixture(t,{maxAttempts:2});
  await f.s.enqueue(ai('limited',1000));
  await f.s.enqueue({id:'mutation',kind:'deterministic'});
  const fail = async () => { throw new RateLimitError(); };
  await f.s.runNext(fail);
  assert.equal((await f.s.runNext(async () => { throw new Error('test'); })).status,'needs_review');
  f.tick(60_000);
  assert.equal((await f.s.runNext(fail)).status,'blocked');
  assert.equal(f.s.report().modelCalls,2);
});
test('interrupted read-only jobs retry, mutations require review; reservation retained', async t => {
  const f = await fixture(t);
  await f.s.enqueue(ai('read-only',150_000));
  await f.s.enqueue({id:'mutation',kind:'deterministic'});
  await f.s.close();
  // Simulated snapshot of a hard interruption after durable started checkpoint.
  const snapshot = JSON.parse(await readFile(f.opts.stateFile,'utf8'));
  for (const j of snapshot.jobs) Object.assign(j,{status:'running',attempts:1});
  snapshot.reservations.push({at:100_000,tokens:150_000});
  snapshot.metrics.modelCalls=1; snapshot.metrics.accountedInputTokens=150_000;
  await writeFile(f.opts.stateFile,JSON.stringify(snapshot));
  await assert.rejects(QuotaScheduler.open(f.opts),/Interrupted/);
  await f.reopen({recover:true});
  assert.equal(f.s.report().jobs.needs_review,1);
  assert.equal((await f.s.runNext(async () => assert.fail())).status,'waiting');
  f.tick(60_000);
  assert.equal((await f.s.runNext(async () => ({}))).jobId,'read-only');
});
test('exclusive owner, idempotent enqueue and policy mismatch', async t => {
  const f = await fixture(t);
  await assert.rejects(QuotaScheduler.open(f.opts),/locked/);
  await f.s.enqueue(ai('same',1000));
  await f.s.runNext(async()=>({}));
  assert.equal(await f.s.enqueue(ai('same',1000)),'completed');
  await assert.rejects(f.s.enqueue(ai('same',2000)),/collision/);
  await f.s.close();
  await assert.rejects(QuotaScheduler.open({...f.opts,maxModelCalls:1}),/mismatch/);
});
test('evidence excerpts are bounded and deduplicated', () => {
  const text = 'x'.repeat(10000);
  const c = compactEvidence([text,text,'small'],3000);
  assert.equal(c.duplicates,1); assert.equal(c.entries[0].truncated,true);
  assert.ok(c.compactedBytes<=3000); assert.equal(c.originalBytes,20005);
  assert.equal(estimateInputTokens('abc'),12003);
});
test('request count independent of token window', async t => {
  const f=await fixture(t,{requestsPerMinute:1});
  await f.s.enqueue(ai('a',1000)); await f.s.enqueue(ai('b',1000));
  await f.s.runNext(async()=>({}));
  assert.equal((await f.s.runNext(async()=>assert.fail())).status,'waiting');
  f.tick(60000);
  assert.equal((await f.s.runNext(async()=>({}))).jobId,'b');
});

test('Gemini adapter uses one pinned provider request, reports tokens and respects retry hint', async () => {
  const { geminiRequest } = await import('../src/gemini-request.mjs');
  let calls=0;
  const args={prompt:'read-only plan',apiKey:'mock-only', fetchImpl:async(url,opts)=>{
    calls++;
    assert.match(url,/^https:\/\/generativelanguage.googleapis.com\//);
    assert.equal(opts.headers['x-goog-api-key'],'mock-only');
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:'plan'}]}}],usageMetadata:{promptTokenCount:123}}));
  }};
  assert.deepEqual(await geminiRequest(args),{text:'plan',inputTokens:123});
  assert.equal(calls,1);
  await assert.rejects(geminiRequest({...args,fetchImpl:async()=>new Response(
    JSON.stringify({error:{details:[{'@type':'type.googleapis.com/google.rpc.RetryInfo',retryDelay:'75.5s'}]}}),
    {status:429,headers:{'retry-after':'60'}})}),e=>e instanceof RateLimitError && e.retryAfterMs===75500);
  await assert.rejects(geminiRequest({...args,fetchImpl:async()=>new Response('',{status:401})}),/HTTP 401/);
});

test('actual killed worker retains completed job and marks uncertain side effects for review', async t => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { unlink } = await import('node:fs/promises');
  const dir=await mkdtemp(join(tmpdir(),'sentinel-kill-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const stateFile=join(dir,'state.json');
  const moduleUrl=new URL('../src/quota-scheduler.mjs',import.meta.url).href;
  const program=`
    import { QuotaScheduler } from ${JSON.stringify(moduleUrl)};
    const s=await QuotaScheduler.open({stateFile:process.argv[1],providerScope:'kill-test'});
    await s.enqueue({id:'complete',kind:'deterministic',replaySafe:true});
    await s.enqueue({id:'possible-write',kind:'deterministic'});
    await s.runNext(async()=>{});
    await s.runNext(async()=>{console.log('started');await new Promise(()=>{setInterval(()=>{},1000)});});
  `;
  const child=spawn(process.execPath,['--input-type=module','-e',program,stateFile],{stdio:['ignore','pipe','pipe']});
  t.after(()=>{if(child.exitCode===null && child.signalCode===null) child.kill('SIGKILL');});
  const exit=once(child,'exit');
  await new Promise((ok,fail)=>{
    const timer=setTimeout(()=>fail(new Error('worker timeout')),5000);
    child.stdout.on('data',data=>{if(String(data).includes('started')){clearTimeout(timer);ok();}});
    child.on('error',error=>{clearTimeout(timer);fail(error);});
    child.on('exit',()=>{clearTimeout(timer);fail(new Error('worker exited before marker'));});
  });
  child.kill('SIGKILL'); await exit;
  const lock=JSON.parse(await readFile(stateFile+'.lock','utf8'));
  assert.equal(lock.pid,child.pid);
  // Only release stale lock after the exact owned child has been observed exiting.
  await unlink(stateFile+'.lock');
  const s=await QuotaScheduler.open({stateFile,providerScope:'kill-test',recover:true});
  try {
    assert.equal(s.report().jobs.completed,1);
    assert.equal(s.report().jobs.needs_review,1);
    assert.equal((await s.runNext(async()=>assert.fail())).status,'idle');
  } finally {await s.close();}
});
