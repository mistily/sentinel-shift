// Run from nightshift with Node 22.21+. Only for the trusted sentinel-test fixture.
// npm scripts are disabled. The regression tests still execute dependency code.
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, appendFileSync, writeFileSync, realpathSync, lstatSync, mkdtempSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const root = realpathSync(process.cwd());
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
async function trial() {
  ensure(cli,'Cannot locate npm-cli.js beside Node. Check your Node installation.');
  ensure(git(root,'rev-parse','--is-inside-work-tree')==='true','Run from nightshift');
  const {prepareWorktree,compareAudits}=await import(pathToFileURL(join(root,'src/repairer.ts')).href);
  const original=read(join(root,fixture,lock));
  const {worktree,base}=await prepareWorktree();
  console.log('Trial checkout',worktree);
  const cwd=join(worktree,fixture);
  ensure(!lstatSync(cwd).isSymbolicLink() && realpathSync(cwd)===cwd,'Unsafe fixture path');
  ensure(git(worktree,'rev-parse','HEAD')===base && !git(worktree,'branch','--show-current'),'Expected detached checkout');
  const evidence=mkdtempSync(join(dirname(root),'sentinel-evidence-'));
  console.log('Evidence',evidence);
  const log=(event,data={})=>appendFileSync(join(evidence,'events.jsonl'),
    JSON.stringify({timestamp:new Date().toISOString(),event,...data})+'\n');
  const save=(file,data)=>writeFileSync(join(evidence,file),data);
  log('prepared',{base,worktree});
  try {
    for(const f of [lock,'package.json','regression.test.cjs']) ensure(lstatSync(join(cwd,f)).isFile(),'Missing or linked '+f);
    ensure(JSON.parse(read(join(cwd,'package.json'))).name==='sentinel-test','Wrong fixture');
    const before=JSON.parse(read(join(cwd,lock)));
    ensure(before.packages['node_modules/lodash'].version==='4.17.20' &&
      before.packages['node_modules/axios'].version==='0.27.2','Unexpected baseline');
    const npm=(args,allowed)=>run(cwd,process.execPath,[cli,...args,'--ignore-scripts','--no-fund'],allowed);
    function verify(stage,expected) {
      log(stage+'-started');
      npm(['ci','--no-audit']);
      const version=p=>JSON.parse(read(join(cwd,'node_modules',p,'package.json'))).version;
      ensure(version('lodash')===expected && version('axios')==='0.27.2','Installed versions differ');
      const tap=run(cwd,process.execPath,['--test','--test-reporter=tap','regression.test.cjs'],[0,1]);
      save(stage+'.tap',tap);
      for(const field of ['tests 6','pass 6','fail 0','skipped 0','cancelled 0','todo 0'])
        ensure(tap.split(/\r?\n/).includes('# '+field),'Regression check failed. See '+stage+'.tap');
      const audit=npm(['audit','--json'],[0,1]);
      save(stage+'.json',audit);
      compareAudits(audit,audit);
      log(stage+'-verified',{lodash:expected,axios:version('axios'),passed:6});
      return audit;
    }
    const b=verify('before','4.17.20');
    ensure(JSON.parse(b).vulnerabilities.lodash,'No Lodash finding in baseline');
    ensure(!git(worktree,'status','--porcelain','-uall'),'Unexpected baseline changes');
    log('updating-lodash');
    npm(['update','lodash','--no-audit']);
    const after=JSON.parse(read(join(cwd,lock)));
    checkLock(before,after);
    const version=after.packages['node_modules/lodash'].version;
    const a=verify('after',version);
    const result=compareAudits(b,a);
    ensure(result.improved && result.resolved.includes('lodash'),'No verified improvement');
    ensure(isDeepStrictEqual(after,JSON.parse(read(join(cwd,lock)))),'Lock changed during verification');
    ensure(git(worktree,'status','--porcelain','-uall')==='M sentinel-test/package-lock.json','Unexpected files changed');
    ensure(!git(worktree,'diff','--cached','--name-only'),'Unexpected staged files');
    ensure(read(join(root,fixture,lock))===original,'Original lockfile changed');
    save('candidate.patch',run(worktree,'git',['diff','--no-ext-diff','--','sentinel-test/package-lock.json']));
    const summary={decision:'REVIEW',base,worktree,lodash:version,axios:'0.27.2 unchanged',tests:'6/6 before and after',...result};
    save('summary.json',JSON.stringify(summary,null,2));
    log('verified',summary);
    console.log(summary);
  } catch(error) {
    log('stopped',{reason:error.message});
    throw error;
  }
}
trial().catch(error=>{console.error('STOP:',error.message);process.exitCode=1;});
