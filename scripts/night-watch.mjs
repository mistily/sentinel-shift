// Run from nightshift with Node 22.21+. Only for the trusted sentinel-test fixture.
// npm scripts are disabled. The regression tests still execute dependency code.
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, appendFileSync, writeFileSync, realpathSync, lstatSync, mkdtempSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const root = realpathSync(new URL('../',import.meta.url));
const fixture = 'sentinel-test';
const lock = 'package-lock.json';
const read = file => readFileSync(file, 'utf8');
const ensure = (ok, message) => { if (!ok) throw new Error(message); };
const bin = dirname(process.execPath);
const cli = [join(bin,'node_modules/npm/bin/npm-cli.js'),
  join(bin,'../lib/node_modules/npm/bin/npm-cli.js')].find(p=>existsSync(p));
function run(cwd, exe, args, allowed=[0]) {
  const r = spawnSync(exe,args,{cwd,encoding:'utf8',shell:false,windowsHide:true,
    timeout:180000,maxBuffer:8*1024*1024,env:{...process.env,NO_COLOR:'1',NODE_OPTIONS:''}});
  if (r.error) throw r.error;
  if (!allowed.includes(r.status)) {
    console.error((r.stderr || r.stdout || '').slice(-1200));
    throw new Error('Failed '+args.slice(0,2).join(' ')+' (exit '+r.status+')');
  }
  return r.stdout;
}
const git = (cwd,...args) => run(cwd,'git',args).trim();
function checkLock(before, after) {
  const key = 'node_modules/lodash';
  const old = before.packages[key], next = after.packages[key];
  ensure(old.version==='4.17.20' && /^4\.\d+\.\d+$/.test(next.version)
    && next.version!==old.version,'Expected a new Lodash 4.x version');
  ensure(next.resolved==='https://registry.npmjs.org/lodash/-/lodash-'+next.version+'.tgz'
    && /^sha512-[A-Za-z0-9+/]+={0,2}$/.test(next.integrity)
    && next.integrity!==old.integrity,'Unexpected Lodash source or integrity');
  const copy = structuredClone(after);
  for(const field of ['version','resolved','integrity']) copy.packages[key][field]=old[field];
  ensure(isDeepStrictEqual(copy,before),'Unexpected lockfile changes');
}
import {renameSync, unlinkSync, mkdirSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {agent,tool,createOmega} from '@future-agi/omega-core';
import {prepareWorktree,compareAudits} from '../src/repairer.ts';
import {geminiRequest} from '../src/gemini-request.mjs';

const flags=process.argv.slice(2);
const mode=flags[0];
ensure(['demo','night'].includes(mode) && flags.slice(1).every(x=>['--resume','--gemini','--pause'].includes(x)), 'Use demo or night [--resume] [--gemini] [--pause]');
const night=mode==='night', live=flags.includes('--gemini'), resume=flags.includes('--resume');
ensure(!night || !flags.includes('--pause'),'Pause is demo only');
ensure(cli,'npm-cli.js missing alongside Node');
ensure(!live || process.env.GEMINI_API_KEY,'Set GEMINI_API_KEY only for opt-in AI mode');
const out=join(dirname(root),'sentinel-'+mode+'-evidence');
if (!resume) {
  ensure(!existsSync(out),'Evidence already exists. Use --resume or archive the previous folder.');
  mkdirSync(out);
}
ensure(realpathSync(out)===out,'Unexpected evidence path');
console.log('Evidence',out);
const file=name=>join(out,name);
const save=(name,data)=>{
  writeFileSync(file(name+'.tmp'),data,{flush:true});
  renameSync(file(name+'.tmp'),file(name));
};
const iso=()=>new Date().toISOString();
const log=(event,data={})=>{
  const line=JSON.stringify({time:iso(),event,...data});
  appendFileSync(file('events.jsonl'),line+'\n',{flush:true}); console.log(line);
};
const owner=file('owner.pid');
if (resume && existsSync(owner)) {
  const pid=Number(read(owner));
  ensure(Number.isSafeInteger(pid)&&pid>0,'Invalid owner');
  try { process.kill(pid,0); throw Error('Run still active'); }
  catch(e){if(e.code!=='ESRCH') throw e;}
  unlinkSync(owner);
}
writeFileSync(owner,String(process.pid),{flag:'wx'});
let state;
const checkpoint=changes=>{
  Object.assign(state,changes);
  save('state.json',JSON.stringify(state,null,2));
};

// One registered Omega tool per role. The local provider chooses a fixed action.
// Optional Gemini supplies a bounded advisory review only, never commands.
async function step(role,name,action) {
  let invoked=false, result, failure;
  const task=tool({name,description:'Execute '+name+' for the fixed sentinel-test checkout.',
    inputSchema:{type:'object',properties:{},additionalProperties:false},
    execute:async()=>{
      ensure(!invoked,'Duplicate action'); invoked=true;
      try{ result=await action(); return result; }catch(e){failure=e; throw e;}
    }});
  const provider={id:'sentinel-local',supports:['text'],async generate(){
    if(!invoked)return {content:'',toolCalls:[{id:'call_'+name,name,arguments:{}}]};
    if(failure) throw failure;
    return {content:JSON.stringify(result)};
  }};
  const worker=agent({id:role,name:role,model:provider.id,instructions:'Run '+name+' once. Return its evidence.',tools:[task]});
  const app=createOmega({providers:[provider],agents:[worker]});
  log('starting',{role,name});
  const run=await app.run(role,'Perform '+name);
  if(failure)throw failure;
  ensure(invoked && result && run.toolResults?.some(t=>t.name===name && t.ok),'Omega did not complete '+name);
  log('completed',{role,name,runId:run.id,traceId:run.traceId,result});
  return result;
}

async function main(){
  const base=git(root,'rev-parse','HEAD');
  const source=join(root,fixture,lock);
  const original=read(source);
  const before=JSON.parse(original);
  ensure(!git(root,'status','--porcelain','--',fixture),'Uncommitted sentinel-test changes');
  ensure(before.packages['node_modules/lodash'].version==='4.17.20' && before.packages['node_modules/axios'].version==='0.27.2','Unexpected baseline');
  state=resume?JSON.parse(read(file('state.json'))):{base,mode,live,start:Date.now(),phase:'new',checks:0};
  ensure(state.base===base && state.mode===mode && state.live===live,'Run configuration changed');
  log(resume?'resume':'start',{base,mode,live,phase:state.phase,checks:state.checks});
  if(state.phase==='done')return;
  if(state.phase==='new'){
    checkpoint({phase:'preparing'});
    const trial=await step('investigator','prepare_checkout',prepareWorktree);
    ensure(trial.base===base,'Base changed');
    checkpoint({phase:'baseline',worktree:trial.worktree});
  }
  ensure(state.phase!=='preparing','Interrupted worktree creation. Inspect git worktree list before starting another run.');
  const w=state.worktree,cwd=join(w,fixture);
  ensure(dirname(w)===dirname(root)&&w.startsWith(join(dirname(root),'sentinel-trial-'))&&realpathSync(w)===w&&realpathSync(cwd)===cwd,'Unsafe checkout');
  const current=()=>JSON.parse(read(join(cwd,lock)));
  function guard(){
    ensure(git(w,'rev-parse','HEAD')===base&&!git(w,'branch','--show-current'),'Checkout moved');
    ensure(read(source)===original&&!git(w,'diff','--cached','--name-only'),'Source or index changed');
    const changed=git(w,'status','--porcelain','-uall');
    ensure(!changed || changed==='M sentinel-test/package-lock.json','Unexpected files changed');
    for(const f of [lock,'package.json','regression.test.cjs'])ensure(lstatSync(join(cwd,f)).isFile(),'Invalid fixture file');
    ensure(JSON.parse(read(join(cwd,'package.json'))).name==='sentinel-test','Wrong target');
  }
  guard();
  const npm=(args,allowed)=>run(cwd,process.execPath,[cli,...args,'--ignore-scripts','--no-fund'],allowed);
  function verify(label,version){
    guard();
    npm(['ci','--no-audit']);
    for(const [pkg,v] of [['lodash',version],['axios','0.27.2']])
      ensure(JSON.parse(read(join(cwd,'node_modules',pkg,'package.json'))).version===v,'Version mismatch');
    const tap=run(cwd,process.execPath,['--test','--test-reporter=tap','regression.test.cjs'],[0,1]);
    save(label+'.tap',tap);
    for(const field of ['tests 6','pass 6','fail 0','skipped 0','cancelled 0','todo 0'])
      ensure(tap.split(/\r?\n/).includes('# '+field),'Regression check failed. Inspect '+label+'.tap');
    const audit=npm(['audit','--json'],[0,1]);
    compareAudits(audit,audit); save(label+'.json',audit); guard();
    return audit;
  }
  if(state.phase==='baseline'){
    await step('investigator','inspect_baseline',()=>{
      ensure(isDeepStrictEqual(current(),before),'Baseline changed');
      const report=JSON.parse(verify('before','4.17.20'));
      ensure(report.vulnerabilities.lodash,'No Lodash finding');
      return {packages:Object.keys(report.vulnerabilities),tests:6};
    });
    checkpoint({phase:'ready'});
    if(flags.includes('--pause')){log('demo-pause',{instruction:'Press Ctrl+C then run demo --resume'}); await wait(600000);}
  }
  if(state.phase==='ready'){
    guard();ensure(isDeepStrictEqual(current(),before),'Unexpected changes before update');
    await step('repairer','update_lodash',()=>{
      checkpoint({phase:'updating'});
      npm(['update','lodash','--no-audit']);
      guard();checkLock(before,current());
      return {version:current().packages['node_modules/lodash'].version};
    });
    checkpoint({phase:'verify',candidate:current()});
  }
  if(state.phase==='updating'){
    throw Error('Interrupted update. Outcome uncertain. Inspect checkout manually. No automatic replay.');
  }
  ensure(state.phase==='verify','Unexpected state');
  const version=state.candidate.packages['node_modules/lodash'].version;
  const interval=30*60*1000;
  const total=night?13:1;
  while(state.checks<total){
    const due=state.next??0;
    while(Date.now()<due){
      log('scheduled-wait',{next:new Date(due).toISOString()});
      await wait(Math.min(300000,due-Date.now()));
    }
    const label='check-'+String(state.checks+1).padStart(2,'0');
    const result=await step('verifier','verify_candidate',()=>{
      guard();checkLock(before,current());
      ensure(isDeepStrictEqual(state.candidate,current()),'Candidate changed');
      const after=verify(label,version);
      ensure(isDeepStrictEqual(state.candidate,current()),'Lock changed during verification');
      const comparison=compareAudits(read(file('before.json')),after);
      ensure(comparison.improved && comparison.resolved.includes('lodash'),'No verified improvement');
      save('candidate.patch',run(w,'git',['diff','--no-ext-diff','--','sentinel-test/package-lock.json']));
      return {...comparison,tests:6,version};
    });
    checkpoint({checks:state.checks+1,next:Date.now()+interval,result});
    log('checkpoint',{checks:state.checks});
  }
  if(live && !state.attempted){
    checkpoint({attempted:true});
    try{
      const answer=await step('reviewer','review_findings',async()=>{
        const r=await geminiRequest({apiKey:process.env.GEMINI_API_KEY,maxOutputTokens:320,
          prompt:'Summarize for a maintainer in 3 sentences. Identify remaining risk and one next check. No commands. Axios 0.27.2 remains unchanged. Evidence '+JSON.stringify(state.result)});
        return {note:r.text.slice(0,1600)};
      });
      checkpoint({note:answer.note});
    }catch{log('advisory-unavailable');}
  }
  guard();
  ensure(isDeepStrictEqual(state.candidate,current()),'Final candidate drift');
  const summary={mode,base,decision:'REVIEW',started:new Date(state.start).toISOString(),ended:iso(),
    checks:state.checks,provider:state.note?'local policy + Gemini advisory':'local policy',...state.result};
  save('summary.json',JSON.stringify(summary,null,2));
  save('morning.md',[
    '# Sentinel Shift | '+mode,'',summary.started+' to '+summary.ended,'',
    'Review the Lodash 4.17.20 → '+version+' patch. No merge performed.',
    'Vulnerable packages went from '+summary.before+' to '+summary.after+'. Axios stayed at 0.27.2. Review it separately.',
    'Six tests passed at baseline and in each of '+state.checks+' candidate checks.',
    'Omega used '+summary.provider+'.','',state.note?'Gemini advisory (unverified)\n\n'+state.note:'',
    '','Base commit '+base,'See candidate.patch, events.jsonl and the numbered audit and TAP files.'
  ].join('\n'));
  log('finished',summary); checkpoint({phase:'done'});
}
try {await main();}
catch(e){ log('stopped',{phase:state?.phase??'preflight',reason:e.message});process.exitCode=1; }
finally {unlinkSync(owner);}
